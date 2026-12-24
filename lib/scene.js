import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);

export function parseSceneChanges(output) {
  const times = new Set();
  for (const match of String(output || '').matchAll(/pts_time:(\d+(?:\.\d+)?)/g)) {
    const time = Number(match[1]);
    if (Number.isFinite(time) && time >= 0) times.add(time);
  }
  return [...times].sort((a, b) => a - b).map((start) => ({ start }));
}

export function refineClipsWithSceneChanges(clips, changes, { minDuration = 5, maxClips = 6 } = {}) {
  if (!Array.isArray(clips) || !clips.length || !Array.isArray(changes) || !changes.length) return clips;
  const cuts = [...new Set(changes.map((change) => Number(change?.start ?? change)).filter((time) => Number.isFinite(time) && time >= 0))].sort((a, b) => a - b);
  if (!cuts.length) return clips;
  const refined = [];
  for (const clip of clips) {
    const start = Number(clip.start);
    const end = Number(clip.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const chunks = [];
    let cursor = start;
    for (const cut of cuts) {
      if (cut <= start + 1 || cut >= end - 1) continue;
      if (cut > cursor) chunks.push({ start: cursor, end: cut });
      cursor = cut;
    }
    if (cursor < end) chunks.push({ start: cursor, end });
    const validChunks = chunks.filter((chunk) => chunk.end - chunk.start >= minDuration);
    if (!validChunks.length) {
      refined.push(clip);
      continue;
    }
    for (const chunk of validChunks) {
      refined.push({ ...clip, start: chunk.start, end: chunk.end, reason: 'Coupes affinées avec la détection des changements de scène.' });
      if (refined.length >= maxClips) break;
    }
    if (refined.length >= maxClips) break;
  }
  return refined.length ? refined : clips;
}

export async function detectSceneChanges(video, { signal, exec = execFileAsync, threshold } = {}) {
  if (typeof video !== 'string' || !video) throw httpError(400, 'Fichier vidéo requis.');
  const sceneThreshold = threshold ?? Number(process.env.SCENE_THRESHOLD ?? 0.35);
  if (!Number.isFinite(sceneThreshold) || sceneThreshold <= 0 || sceneThreshold > 1) throw httpError(400, 'Seuil de détection de scène invalide.');
  try {
    const { stderr } = await exec('ffmpeg', [
      '-hide_banner', '-i', video,
      '-vf', `select='gt(scene,${sceneThreshold})',showinfo`,
      '-an', '-f', 'null', '-',
    ], { encoding: 'utf8', timeout: 600000, maxBuffer: 4 * 1024 * 1024, signal });
    return parseSceneChanges(stderr);
  } catch (error) {
    if (signal?.aborted) throw httpError(409, 'Détection des scènes annulée.');
    if (error.code === 'ENOENT') throw httpError(503, 'FFmpeg est introuvable. Installe FFmpeg pour détecter les scènes.');
    throw httpError(422, 'FFmpeg n’a pas pu détecter les changements de scène.');
  }
}
