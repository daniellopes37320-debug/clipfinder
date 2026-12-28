import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { probeVideo } from './video.js';
import { httpError } from './errors.js';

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
    // Vidéo trop large (ex: 16:9 -> 9:16) : on coupe les côtés
    const cropH = evenDown(height);
    const cropW = evenNear(height * ratio);
    return { cropW, cropH, x: Math.floor((width - cropW) / 2), y: 0 };
  }
  // Vidéo trop haute : on coupe haut/bas
  const cropW = evenDown(width);
  const cropH = evenNear(width / ratio);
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

async function runFfmpeg(args, signal, exec = execFileAsync) {
  try {
    await exec('ffmpeg', args, { timeout: 600000, maxBuffer: 1024 * 1024, signal });
  } catch (error) {
    if (signal?.aborted) throw httpError(409, 'Export annulé.');
    if (error.code === 'ENOENT') throw httpError(500, 'FFmpeg est introuvable. Installe FFmpeg et vérifie son installation.');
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
} = {}) {
  if (!EXPORT_ID_PATTERN.test(exportId)) throw httpError(400, 'Identifiant d’export invalide.');
  if (!plan || !Array.isArray(plan.clips) || plan.clips.length < 1 || plan.clips.length > 6) {
    throw httpError(422, 'Le plan doit contenir entre 1 et 6 clips.');
  }
  const info = await probe(video, { signal });
  const options = resolveExportOptions(quality, format);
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
  try {
    for (let index = 0; index < clips.length; index += 1) {
      if (signal?.aborted) throw httpError(409, 'Export annulé.');
      const { start, end } = clips[index];
      const finalName = `short-${exportId}-${index + 1}.mp4`;
      const finalPath = path.join(outDir, finalName);
      if (await pathExists(finalPath)) throw httpError(409, 'Un export avec ce nom existe déjà.');
      const temporaryPath = path.join(outDir, `.${finalName}.${randomBytes(4).toString('hex')}.tmp.mp4`);
      temporaryPaths.push(temporaryPath);
      const filters = `crop=${cropW}:${cropH}:${x}:${y},scale=${options.width}:${options.height}:flags=${options.scaleFlags}`;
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
      ], signal, exec);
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
  }
}
