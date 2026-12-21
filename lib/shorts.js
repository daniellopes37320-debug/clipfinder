import fs from 'node:fs/promises';
import path from 'node:path';
import { serveMedia } from './media.js';
import { httpError } from './errors.js';

const SHORT_NAME_PATTERN = /^(?:short-\d+|short-[a-f0-9]{16}-\d+)\.mp4$/;

async function resolveShort(shortsDir, name) {
  if (!SHORT_NAME_PATTERN.test(name)) throw httpError(400, 'Nom de Short invalide.');
  await fs.mkdir(shortsDir, { recursive: true });
  const root = await fs.realpath(shortsDir);
  const entries = await fs.readdir(root, { withFileTypes: true });
  if (!entries.some((entry) => entry.isFile() && entry.name === name)) {
    throw httpError(404, 'Short introuvable.');
  }
  const filePath = path.join(root, name);
  const realPath = await fs.realpath(filePath);
  const stat = await fs.lstat(realPath);
  if (path.dirname(realPath) !== root || path.basename(realPath) !== name || !stat.isFile() || stat.isSymbolicLink()) {
    throw httpError(400, 'Chemin de Short invalide.');
  }
  return realPath;
}

export async function listShorts(shortsDir) {
  await fs.mkdir(shortsDir, { recursive: true });
  const entries = await fs.readdir(shortsDir, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && SHORT_NAME_PATTERN.test(entry.name));
  const shorts = await Promise.all(files.map(async (entry) => {
    try {
      const filePath = path.join(shortsDir, entry.name);
      const stat = await fs.lstat(filePath);
      if (!stat.isFile() || stat.isSymbolicLink()) return null;
      return {
        name: entry.name,
        url: `/media/shorts/${entry.name}`,
        size: stat.size,
        updatedAt: stat.mtimeMs,
      };
    } catch {
      return null;
    }
  }));
  return shorts.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export async function deleteShort(shortsDir, name) {
  const filePath = await resolveShort(shortsDir, name);
  await fs.unlink(filePath);
  return { name };
}

export async function serveShort(req, res, shortsDir, name) {
  try {
    const filePath = await resolveShort(shortsDir, name);
    await serveMedia(req, res, filePath, 'video/mp4');
  } catch (error) {
    if (!res.headersSent) res.writeHead(error.statusCode === 400 ? 400 : 404);
    if (!res.destroyed) res.end();
  }
}
