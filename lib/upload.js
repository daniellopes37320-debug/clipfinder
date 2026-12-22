import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { probeVideo } from './video.js';
import { httpError } from './errors.js';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
const UPLOAD_ID_PATTERN = /^[a-f0-9]{16}$/;

async function videoEntries(uploadDir) {
  await fs.mkdir(uploadDir, { recursive: true });
  const entries = await fs.readdir(uploadDir, { withFileTypes: true });
  return entries.filter((entry) => {
    if (!entry.isFile()) return false;
    const extension = path.extname(entry.name);
    const id = path.basename(entry.name, extension);
    return VIDEO_EXTENSIONS.has(extension.toLowerCase()) && UPLOAD_ID_PATTERN.test(id);
  });
}

async function checkCapacity(uploadDir, { maxUploads, maxTotalBytes }, declaredSize = 0) {
  const entries = await videoEntries(uploadDir);
  if (entries.length >= maxUploads) throw httpError(413, 'Le nombre maximal de vidéos importées est atteint.');
  const stats = await Promise.all(entries.map((entry) => fs.stat(path.join(uploadDir, entry.name))));
  const total = stats.reduce((sum, stat) => sum + stat.size, 0);
  if (declaredSize > 0 && total + declaredSize > maxTotalBytes) throw httpError(413, 'L’espace maximal consacré aux imports est atteint.');
  return total;
}

async function totalVideoSize(uploadDir) {
  const entries = await videoEntries(uploadDir);
  const stats = await Promise.all(entries.map((entry) => fs.stat(path.join(uploadDir, entry.name))));
  return stats.reduce((sum, stat) => sum + stat.size, 0);
}

export async function saveUpload(req, {
  url,
  uploadDir,
  maxBytes = 4 * 1024 ** 3,
  maxUploads = 20,
  maxTotalBytes = 50 * 1024 ** 3,
  validateVideo = probeVideo,
  signal,
} = {}) {
  if (signal?.aborted) throw httpError(409, 'Import annulé.');
  const name = path.basename(url.searchParams.get('name') || 'video.mp4').slice(0, 255);
  const extension = path.extname(name).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(extension)) throw httpError(415, 'Format vidéo non pris en charge.');
  const declaredHeader = Number(req.headers['content-length']);
  const declaredSize = Number.isFinite(declaredHeader) && declaredHeader >= 0 ? declaredHeader : 0;
  if (declaredSize > maxBytes) {
    req.resume();
    throw httpError(413, `Fichier trop volumineux. Maximum ${Math.round(maxBytes / 1024 ** 3)} Go.`);
  }
  let existingTotalBytes = 0;
  try {
    existingTotalBytes = await checkCapacity(uploadDir, { maxUploads, maxTotalBytes }, declaredSize);
  } catch (error) {
    req.resume();
    throw error;
  }
  const uploadId = randomBytes(8).toString('hex');
  const temporaryPath = path.join(uploadDir, `${uploadId}.upload.tmp`);
  const filePath = path.join(uploadDir, `${uploadId}${extension}`);
  let size = 0;
  let finalCreated = false;
  const counter = new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        callback(httpError(413, `Fichier trop volumineux. Maximum ${Math.round(maxBytes / 1024 ** 3)} Go.`));
        return;
      }
      if (existingTotalBytes + size > maxTotalBytes) {
        callback(httpError(413, 'L’espace maximal consacré aux imports est atteint.'));
        return;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(req, counter, createWriteStream(temporaryPath, { flags: 'wx' }));
    if (signal?.aborted) throw httpError(409, 'Import annulé.');
    const info = await validateVideo(temporaryPath, { signal });
    if (!info || !Number.isFinite(info.duration) || !Number.isFinite(info.width) || !Number.isFinite(info.height) || info.duration <= 0 || info.width <= 0 || info.height <= 0) {
      throw httpError(422, 'Le fichier ne semble pas être une vidéo valide.');
    }
    if (await totalVideoSize(uploadDir) + size > maxTotalBytes) {
      throw httpError(413, 'L’espace maximal consacré aux imports est atteint.');
    }
    if (signal?.aborted) throw httpError(409, 'Import annulé.');
    await fs.rename(temporaryPath, filePath);
    finalCreated = true;
    if (signal?.aborted) throw httpError(409, 'Import annulé.');
    await fs.writeFile(`${filePath}.json`, JSON.stringify({ name }), { encoding: 'utf8', mode: 0o600 });
    return { uploadId, name, size };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    if (finalCreated) {
      await fs.unlink(filePath).catch(() => {});
      await fs.unlink(`${filePath}.json`).catch(() => {});
    }
    throw error;
  }
}

export async function resolveUpload(uploadDir, id) {
  if (!UPLOAD_ID_PATTERN.test(id)) throw httpError(400, 'Identifiant de vidéo invalide.');
  await fs.mkdir(uploadDir, { recursive: true });
  const root = await fs.realpath(uploadDir);
  const entries = await videoEntries(root);
  const entry = entries.find((candidate) => path.basename(candidate.name, path.extname(candidate.name)) === id);
  if (!entry) throw httpError(404, 'Vidéo importée introuvable.');
  const filePath = path.join(root, entry.name);
  const realPath = await fs.realpath(filePath);
  const stat = await fs.lstat(realPath);
  if (path.dirname(realPath) !== root || path.basename(realPath) !== entry.name || !stat.isFile() || stat.isSymbolicLink()) {
    throw httpError(400, 'Chemin de vidéo invalide.');
  }
  let name = entry.name;
  try {
    const metadata = JSON.parse(await fs.readFile(`${realPath}.json`, 'utf8'));
    if (typeof metadata.name === 'string' && metadata.name) name = path.basename(metadata.name);
  } catch {
    // Les anciens imports sans métadonnées restent utilisables.
  }
  return { id, path: realPath, name, size: stat.size, updatedAt: stat.mtimeMs };
}

export async function listUploads(uploadDir) {
  const entries = await videoEntries(uploadDir);
  const videos = await Promise.all(entries.map(async (entry) => {
    const id = path.basename(entry.name, path.extname(entry.name));
    try {
      const video = await resolveUpload(uploadDir, id);
      return { id, name: video.name, size: video.size, updatedAt: video.updatedAt, url: `/media/uploads/${id}`, thumbnailUrl: `/api/thumbnails/upload/${id}` };
    } catch {
      return null;
    }
  }));
  return videos.filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteUpload(uploadDir, id) {
  const video = await resolveUpload(uploadDir, id);
  await fs.unlink(video.path);
  await fs.unlink(`${video.path}.json`).catch(() => {});
  return { id };
}
