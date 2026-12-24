import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { probeVideo } from './video.js';
import { httpError } from './errors.js';
import { formatSubtitles, subtitlesForClip } from './subtitles.js';

const execFileAsync = promisify(execFile);
const EXPORT_ID_PATTERN = /^[a-f0-9]{16}$/;
const FORMATS = {
  '9:16': { ratio: 9 / 16, dimensions: { 720: [720, 1280], 1080: [1080, 1920] } },
  '1:1': { ratio: 1, dimensions: { 720: [720, 720], 1080: [1080, 1080] } },
  '16:9': { ratio: 16 / 9, dimensions: { 720: [1280, 720], 1080: [1920, 1080] } },
};

function evenDown(value) {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function evenNear(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function computeCrop(width, height, ratio = 9 / 16) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(ratio) || width <= 0 || height <= 0 || ratio <= 0) {
    throw httpError(400, 'Dimensions ou ratio d’export invalides.');
  }
  if (width / height > ratio) {
    const cropH = evenDown(height);
    const cropW = Math.min(evenDown(width), evenNear(height * ratio));
    return { cropW, cropH, x: Math.floor((width - cropW) / 2), y: 0 };
  }
  const cropW = evenDown(width);
  const cropH = Math.min(evenDown(height), evenNear(width / ratio));
  return { cropW, cropH, x: 0, y: Math.floor((height - cropH) / 2) };
}

export function resolveExportOptions(quality = '720', format = '9:16') {
  const formatKey = String(format);
  if (!Object.hasOwn(FORMATS, formatKey)) throw httpError(400, 'Format inconnu. Utilise 9:16, 1:1 ou 16:9.');
  const selectedFormat = FORMATS[formatKey];
  const qualityKey = String(quality);
  if (!['720', '1080'].includes(qualityKey)) throw httpError(400, 'Qualité inconnue. Utilise 720 ou 1080.');
  const [width, height] = selectedFormat.dimensions[qualityKey];
  return {
    width,
    height,
    ratio: selectedFormat.ratio,
    preset: qualityKey === '1080' ? 'veryfast' : 'ultrafast',
    crf: qualityKey === '1080' ? 23 : 26,
    scaleFlags: qualityKey === '1080' ? 'lanczos' : 'fast_bilinear',
  };
}

export function resolveBurnOptions({ fontName = 'Arial', fontSize = 24 } = {}) {
  const font = String(fontName || 'Arial').trim();
  const size = Number(fontSize);
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(font) || !Number.isInteger(size) || size < 12 || size > 96) {
    throw httpError(400, 'Police ou taille de sous-titres invalide.');
  }
  return { fontName: font, fontSize: size };
}

function escapeFilterPath(filePath) {
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

async function runFfmpeg(args, signal, exec = execFileAsync, burningSubtitles = false) {
  try {
    await exec('ffmpeg', args, { timeout: 600000, maxBuffer: 1024 * 1024, signal });
  } catch (error) {
    if (signal?.aborted) throw httpError(409, 'Export annulé.');
    if (error.code === 'ENOENT') throw httpError(500, 'FFmpeg est introuvable. Installe FFmpeg et vérifie son installation.');
    if (burningSubtitles) throw httpError(422, 'FFmpeg n’a pas pu intégrer les sous-titres. Vérifie que libass est disponible.');
    throw httpError(422, 'FFmpeg n’a pas pu générer la vidéo. Vérifie la source et les moments sélectionnés.');
  }
}

async function pathExists(filePath) {
  try {
    await fs.lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function exportClips({
  plan,
  video,
  outDir,
  quality = '720',
  format = '9:16',
  exportId = randomBytes(8).toString('hex'),
  signal,
  onProgress,
  exec = execFileAsync,
  probe = probeVideo,
  burnSubtitles = false,
  fontName = 'Arial',
  fontSize = 24,
} = {}) {
  if (!EXPORT_ID_PATTERN.test(exportId)) throw httpError(400, 'Identifiant d’export invalide.');
  if (!plan || !Array.isArray(plan.clips) || plan.clips.length < 1 || plan.clips.length > 6) {
    throw httpError(422, 'Le plan doit contenir entre 1 et 6 clips.');
  }
  const info = await probe(video, { signal });
  const options = resolveExportOptions(quality, format);
  const burnOptions = burnSubtitles ? resolveBurnOptions({ fontName, fontSize }) : null;
  const clips = plan.clips.map((clip, index) => {
    const start = Number(clip?.start);
    const end = Number(clip?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > info.duration || end - start < 1 || end - start > 95) {
      throw httpError(422, `Clip ${index + 1} : bornes invalides pour cette vidéo.`);
    }
    return { start, end };
  });
  if (typeof onProgress === 'function') await onProgress({ completed: 0, total: clips.length, current: 0, name: null });
  await fs.mkdir(outDir, { recursive: true });
  const { cropW, cropH, x, y } = computeCrop(info.width, info.height, options.ratio);
  const outputs = [];
  const temporaryPaths = [];
  const temporarySubtitlePaths = [];
  try {
    for (let index = 0; index < clips.length; index += 1) {
      if (signal?.aborted) throw httpError(409, 'Export annulé.');
      const { start, end } = clips[index];
      const finalName = `short-${exportId}-${index + 1}.mp4`;
      const finalPath = path.join(outDir, finalName);
      if (await pathExists(finalPath)) throw httpError(409, 'Un export avec ce nom existe déjà.');
      const temporaryPath = path.join(outDir, `.${finalName}.${randomBytes(4).toString('hex')}.tmp.mp4`);
      temporaryPaths.push(temporaryPath);
      let filters = `crop=${cropW}:${cropH}:${x}:${y},scale=${options.width}:${options.height}:flags=${options.scaleFlags}`;
      if (burnOptions) {
        const subtitlePath = path.join(outDir, `.${finalName}.${randomBytes(4).toString('hex')}.srt`);
        temporarySubtitlePaths.push(subtitlePath);
        const content = formatSubtitles(subtitlesForClip(plan.clips[index], 'srt'), 'srt');
        if (!content) throw httpError(422, `Clip ${index + 1} : aucun texte à intégrer.`);
        await fs.writeFile(subtitlePath, content, { encoding: 'utf8', flag: 'wx' });
        filters += `,subtitles=filename='${escapeFilterPath(subtitlePath)}':force_style='FontName=${burnOptions.fontName},FontSize=${burnOptions.fontSize}'`;
      }
      await runFfmpeg([
        '-n',
        '-ss', String(start),
        '-i', video,
        '-t', String(end - start),
        '-vf', filters,
        '-c:v', 'libx264',
        '-preset', options.preset,
        '-crf', String(options.crf),
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        temporaryPath,
      ], signal, exec, Boolean(burnOptions));
      await fs.rename(temporaryPath, finalPath);
      outputs.push(finalPath);
      if (typeof onProgress === 'function') await onProgress({ completed: outputs.length, total: clips.length, current: index + 1, name: finalName });
    }
    return outputs;
  } catch (error) {
    await Promise.all(temporaryPaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
    const cancelled = signal?.aborted || error.statusCode === 409;
    if (!cancelled || outputs.length === 0) await Promise.all(outputs.map((filePath) => fs.unlink(filePath).catch(() => {})));
    else error.partialOutputs = outputs;
    throw error;
  } finally {
    await Promise.all(temporarySubtitlePaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
  }
}
