import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { probeVideo } from './video.js';

const execFileAsync = promisify(execFile);

function evenDown(value) {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function evenNear(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function computeCrop(width, height) {
  const ratio = 9 / 16;
  if (width / height > ratio) {
    const cropH = evenDown(height);
    const cropW = Math.min(evenDown(width), evenNear(height * ratio));
    return { cropW, cropH, x: Math.floor((width - cropW) / 2), y: 0 };
  }
  const cropW = evenDown(width);
  const cropH = Math.min(evenDown(height), evenNear(width / ratio));
  return { cropW, cropH, x: 0, y: Math.floor((height - cropH) / 2) };
}

export function resolveExportOptions(quality = '720') {
  if (String(quality) === '1080') return { width: 1080, height: 1920, preset: 'veryfast', crf: 23, scaleFlags: 'lanczos' };
  if (String(quality) === '720') return { width: 720, height: 1280, preset: 'ultrafast', crf: 26, scaleFlags: 'fast_bilinear' };
  throw new Error('Qualité inconnue. Utilise 720 ou 1080.');
}

async function runFfmpeg(args) {
  try {
    await execFileAsync('ffmpeg', args, { timeout: 600000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('ffmpeg est introuvable. Installe FFmpeg et vérifie ffmpeg -version.');
    const details = String(error.stderr || error.message).trim().split('\n').slice(-3).join(' ');
    throw new Error(`ffmpeg a échoué : ${details}`);
  }
}

export async function exportClips({ plan, video, outDir, quality = '720' }) {
  const info = await probeVideo(video);
  const options = resolveExportOptions(quality);
  const clips = Array.isArray(plan.clips) ? plan.clips : [];
  if (!clips.length) throw new Error('Le plan ne contient aucun clip.');
  await fs.mkdir(outDir, { recursive: true });
  const { cropW, cropH, x, y } = computeCrop(info.width, info.height);
  const outputs = [];
  for (let index = 0; index < clips.length; index += 1) {
    const start = Math.max(0, Number(clips[index].start) || 0);
    const end = Math.min(info.duration, Number(clips[index].end) || 0);
    if (end - start < 1) throw new Error(`Clip ${index + 1} : bornes invalides pour cette vidéo.`);
    const outPath = path.join(outDir, `short-${index + 1}.mp4`);
    await runFfmpeg([
      '-y',
      '-ss', String(start),
      '-i', video,
      '-t', String(end - start),
      '-vf', `crop=${cropW}:${cropH}:${x}:${y},scale=${options.width}:${options.height}:flags=${options.scaleFlags}`,
      '-c:v', 'libx264',
      '-preset', options.preset,
      '-crf', String(options.crf),
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      outPath,
    ]);
    outputs.push(outPath);
  }
  return outputs;
}
