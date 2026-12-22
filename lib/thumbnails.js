import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);
const defaultCache = new Map();
const MAX_CACHE_ENTRIES = 60;

function validStart(value) {
  const start = Number(value);
  if (!Number.isFinite(start) || start < 0 || start > 86400) throw httpError(400, 'Position de miniature invalide.');
  return start;
}

export async function createVideoThumbnail(filePath, { start = 0, cache = defaultCache, exec = execFileAsync } = {}) {
  if (typeof filePath !== 'string' || !filePath) throw httpError(400, 'Fichier vidéo requis.');
  const position = validStart(start);
  const stat = await fs.stat(filePath);
  const key = `${filePath}:${stat.mtimeMs}:${stat.size}:${position}`;
  if (cache.has(key)) return cache.get(key);
  try {
    const { stdout } = await exec('ffmpeg', [
      '-v', 'error',
      '-ss', String(position),
      '-i', filePath,
      '-frames:v', '1',
      '-vf', 'scale=270:480:force_original_aspect_ratio=decrease,pad=270:480:(ow-iw)/2:(oh-ih)/2:color=black',
      '-q:v', '3',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1',
    ], { encoding: 'buffer', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
    const data = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '');
    if (!data.length) throw new Error('Image vide');
    const thumbnail = { data, contentType: 'image/jpeg' };
    cache.set(key, thumbnail);
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    return thumbnail;
  } catch (error) {
    if (error.statusCode) throw error;
    if (error.code === 'ENOENT') throw httpError(503, 'FFmpeg est introuvable. Installe FFmpeg pour générer les miniatures.');
    throw httpError(422, 'Impossible de générer la miniature de cette vidéo.');
  }
}
