import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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

export function normalizeTranscript(raw) {
  if (!Array.isArray(raw)) return [];
  const durations = raw.map((item) => Number(item.duration) || 0).filter((value) => value > 0).sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : 0;
  const scale = median > 100 ? 0.001 : 1;
  return raw
    .map((item) => ({
      start: (Number(item.offset ?? item.start) || 0) * scale,
      dur: (Number(item.duration) || 0) * scale,
      text: String(item.text || '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&amp;#39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim(),
    }))
    .filter((item) => item.text && item.dur > 0 && Number.isFinite(item.start))
    .sort((a, b) => a.start - b.start);
}

export async function fetchTranscript(videoId) {
  const { YoutubeTranscript } = await import('youtube-transcript');
  const raw = await YoutubeTranscript.fetchTranscript(videoId);
  const segments = normalizeTranscript(raw);
  if (!segments.length) throw new Error('Aucune transcription exploitable.');
  return segments;
}

export async function probeVideo(file) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      { timeout: 30000 },
    );
    const data = JSON.parse(stdout);
    const stream = data.streams?.[0];
    const duration = Number(data.format?.duration);
    const width = Number(stream?.width);
    const height = Number(stream?.height);
    if (!(duration > 0) || !(width > 0) || !(height > 0)) throw new Error('métadonnées incomplètes');
    return { duration, width, height };
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('ffprobe est introuvable. Installe FFmpeg et vérifie ffprobe -version.');
    throw new Error(`Impossible de lire la vidéo « ${file} » : ${error.message}`);
  }
}
