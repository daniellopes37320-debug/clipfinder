import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);

export async function saveUpload(req, { url, uploadDir, maxBytes = 4 * 1024 ** 3 }) {
  const name = path.basename(url.searchParams.get('name') || 'video.mp4');
  const extension = path.extname(name).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(extension)) throw new Error('Format vidéo non pris en charge.');
  await fs.mkdir(uploadDir, { recursive: true });
  const uploadId = randomBytes(8).toString('hex');
  const filePath = path.join(uploadDir, `${uploadId}${extension}`);
  let size = 0;
  const counter = new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        callback(new Error(`Fichier trop volumineux. Maximum ${Math.round(maxBytes / 1024 ** 3)} Go.`));
        return;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(req, counter, createWriteStream(filePath));
  } catch (error) {
    await fs.unlink(filePath).catch(() => {});
    throw error;
  }
  return { uploadId, path: filePath, name, size };
}
