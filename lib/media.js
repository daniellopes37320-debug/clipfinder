import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

async function regularFileStat(filePath) {
  try {
    const stat = await fs.lstat(filePath);
    return stat.isFile() && !stat.isSymbolicLink() ? stat : null;
  } catch {
    return null;
  }
}

function parseRange(header, size) {
  if (!header) return { start: 0, end: Math.max(0, size - 1), partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
    end = Math.min(end, size - 1);
  }
  if (start >= size || end < start) return null;
  return { start, end, partial: true };
}

export async function serveMedia(req, res, filePath, contentType = 'video/mp4') {
  const stat = await regularFileStat(filePath);
  if (!stat) {
    res.writeHead(404);
    res.end();
    return;
  }
  const range = parseRange(req.headers.range, stat.size);
  if (req.headers.range && !range) {
    res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
    res.end();
    return;
  }
  const status = range.partial ? 206 : 200;
  const headers = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'content-length': range.partial ? range.end - range.start + 1 : stat.size,
  };
  if (range.partial) headers['content-range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
  if (req.method === 'HEAD' || stat.size === 0) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  res.writeHead(status, headers);
  const stream = createReadStream(filePath, range.partial ? { start: range.start, end: range.end } : {});
  res.on('close', () => stream.destroy());
  try {
    await pipeline(stream, res);
  } catch {
    if (!res.destroyed) res.destroy();
  }
}
