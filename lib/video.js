import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { httpError } from './errors.js';
import { combineSignals } from './signals.js';

const execFileAsync = promisify(execFile);

export function extractVideoId(input = '') {
  const value = String(input).trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    let id = null;
    if (host === 'youtu.be') {
      id = url.pathname.split('/').filter(Boolean)[0] || null;
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      id = url.searchParams.get('v');
      if (!id) id = (url.pathname.match(/\/(?:embed|shorts|live|v)\/([\w-]{11})/) || [])[1] || null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function cleanTranscriptText(value) {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&amp;#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTranscript(raw, totalSeconds) {
  if (!Array.isArray(raw)) return [];
  const candidates = raw.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const offset = Number(item.offset ?? item.start);
    const duration = Number(item.duration);
    if (!Number.isFinite(offset) || !Number.isFinite(duration) || offset < 0 || duration <= 0) return null;
    const text = cleanTranscriptText(item.text);
    return text ? { offset, duration, text } : null;
  }).filter(Boolean);
  const durations = candidates.map((item) => item.duration).sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : 0;
  let scale = median > 100 ? 0.001 : 1;
  if (Number.isFinite(totalSeconds) && totalSeconds > 0 && candidates.length) {
    const maxEnd = Math.max(...candidates.map((item) => item.offset + item.duration));
    const millisecondsEnd = maxEnd / 1000;
    if (maxEnd > totalSeconds * 1.5 && millisecondsEnd <= totalSeconds * 1.5) scale = 0.001;
    else if (maxEnd <= totalSeconds * 1.5 && millisecondsEnd < totalSeconds * 0.25) scale = 1;
  }
  return candidates.map((item) => ({
    start: item.offset * scale,
    dur: item.duration * scale,
    text: item.text,
  })).filter((item) => Number.isFinite(item.start) && item.start >= 0 && Number.isFinite(item.dur) && item.dur > 0)
    .sort((a, b) => a.start - b.start);
}

export async function fetchTranscript(videoId, { lang, timeoutMs = 15000, totalSeconds, signal } = {}) {
  const { YoutubeTranscript } = await import('youtube-transcript');
  const timedFetch = (input, init = {}) => fetch(input, {
    ...init,
    signal: combineSignals(AbortSignal.timeout(timeoutMs), signal),
  });
  const raw = await YoutubeTranscript.fetchTranscript(videoId, { lang, fetch: timedFetch });
  const segments = normalizeTranscript(raw, totalSeconds);
  if (!segments.length) throw httpError(422, 'Aucune transcription exploitable.');
  return segments;
}

export async function probeVideo(file, { signal } = {}) {
  if (typeof file !== 'string' || !file) throw httpError(400, 'Fichier vidéo requis.');
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      { timeout: 30000, maxBuffer: 1024 * 1024, signal },
    );
    const data = JSON.parse(stdout);
    const stream = data.streams?.[0];
    const duration = Number(data.format?.duration);
    const width = Number(stream?.width);
    const height = Number(stream?.height);
    if (!Number.isFinite(duration) || !Number.isFinite(width) || !Number.isFinite(height) || duration <= 0 || width <= 0 || height <= 0) {
      throw new Error('Métadonnées vidéo incomplètes.');
    }
    return { duration, width, height };
  } catch (error) {
    if (signal?.aborted) throw httpError(409, 'Opération annulée.');
    if (error.code === 'ENOENT') throw httpError(500, 'FFmpeg/ffprobe est introuvable. Installe FFmpeg et vérifie son installation.');
    if (error.statusCode) throw error;
    throw httpError(422, 'Le fichier ne semble pas être une vidéo valide ou lisible.');
  }
}
