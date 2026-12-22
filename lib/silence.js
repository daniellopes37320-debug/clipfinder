import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);

export function parseSilenceDetect(output) {
  const intervals = [];
  let start = null;
  for (const line of String(output || '').split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(\d+(?:\.\d+)?)/);
    if (startMatch) {
      start = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/);
    if (endMatch && start !== null) {
      const end = Number(endMatch[1]);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        intervals.push({ start, end, duration: end - start });
      }
      start = null;
    }
  }
  return intervals;
}

function normalizedSilences(silences) {
  const sorted = (Array.isArray(silences) ? silences : [])
    .map((silence) => ({
      start: Number(silence?.start),
      end: Number(silence?.end),
    }))
    .filter((silence) => Number.isFinite(silence.start) && Number.isFinite(silence.end) && silence.start >= 0 && silence.end > silence.start)
    .sort((a, b) => a.start - b.start);
  const merged = [];
  for (const silence of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && silence.start <= previous.end) previous.end = Math.max(previous.end, silence.end);
    else merged.push({ ...silence });
  }
  return merged;
}

export function refineClipsWithSilences(clips, silences, { minDuration = 5, maxClips = 6 } = {}) {
  if (!Array.isArray(clips) || !clips.length || !normalizedSilences(silences).length) return clips;
  const intervals = normalizedSilences(silences);
  const refined = [];
  for (const clip of clips) {
    const start = Number(clip.start);
    const end = Number(clip.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const chunks = [];
    let cursor = start;
    for (const silence of intervals) {
      if (silence.end <= start || silence.start >= end) continue;
      const silenceStart = Math.max(start, silence.start);
      const silenceEnd = Math.min(end, silence.end);
      if (silenceStart > cursor) chunks.push({ start: cursor, end: silenceStart });
      cursor = Math.max(cursor, silenceEnd);
    }
    if (cursor < end) chunks.push({ start: cursor, end });
    const validChunks = chunks.filter((chunk) => chunk.end - chunk.start >= minDuration);
    if (!validChunks.length) {
      refined.push(clip);
      continue;
    }
    for (const chunk of validChunks) {
      refined.push({
        ...clip,
        start: chunk.start,
        end: chunk.end,
        reason: 'Coupes affinées avec la détection des silences FFmpeg.',
      });
      if (refined.length >= maxClips) break;
    }
    if (refined.length >= maxClips) break;
  }
  return refined.length ? refined : clips;
}

export async function detectSilences(video, { signal, exec = execFileAsync } = {}) {
  if (typeof video !== 'string' || !video) throw httpError(400, 'Fichier vidéo requis.');
  try {
    const { stderr } = await exec('ffmpeg', [
      '-hide_banner', '-i', video,
      '-af', 'silencedetect=noise=-35dB:duration=1.5',
      '-f', 'null', '-',
    ], { encoding: 'utf8', timeout: 600000, maxBuffer: 4 * 1024 * 1024, signal });
    return parseSilenceDetect(stderr);
  } catch (error) {
    if (signal?.aborted) throw httpError(409, 'Détection des silences annulée.');
    if (error.code === 'ENOENT') throw httpError(503, 'FFmpeg est introuvable. Installe FFmpeg pour détecter les silences.');
    throw httpError(422, 'FFmpeg n’a pas pu détecter les silences de cette vidéo.');
  }
}
