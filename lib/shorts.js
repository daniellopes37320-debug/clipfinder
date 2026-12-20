import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';

export async function listShorts(shortsDir) {
  await fs.mkdir(shortsDir, { recursive: true });
  const entries = await fs.readdir(shortsDir, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && /^short-\d+\.mp4$/.test(entry.name));
  const shorts = await Promise.all(files.map(async (entry) => {
    const filePath = path.join(shortsDir, entry.name);
    const stat = await fs.stat(filePath);
    return {
      name: entry.name,
      url: `/media/shorts/${entry.name}`,
      size: stat.size,
      updatedAt: stat.mtimeMs,
    };
  }));
  return shorts.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export async function serveShort(req, res, shortsDir, name) {
  if (!/^short-\d+\.mp4$/.test(name)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const filePath = path.join(shortsDir, name);
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader('content-type', 'video/mp4');
  res.setHeader('accept-ranges', 'bytes');
  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || end < start) {
        res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'content-range': `bytes ${start}-${end}/${stat.size}`,
        'content-length': end - start + 1,
      });
      createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }
  res.writeHead(200, { 'content-length': stat.size });
  createReadStream(filePath).pipe(res);
}
