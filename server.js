import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeVideo } from './lib/analyze.js';
import { exportClips } from './lib/export.js';
import { saveUpload } from './lib/upload.js';
import { listShorts, serveShort } from './lib/shorts.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(root, 'public', 'index.html');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 1000000) throw new Error('Requête trop grande.');
  }
  return JSON.parse(data || '{}');
}

export function createServer({
  analyze = analyzeVideo,
  exportVideo = exportClips,
  uploadDir = path.join(root, 'tmp', 'uploads'),
  shortsDir = path.join(root, 'shorts'),
} = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        const html = await fs.readFile(htmlPath, 'utf8');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/shorts') {
        sendJson(res, 200, { shorts: await listShorts(shortsDir) });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/media/shorts/')) {
        const name = decodeURIComponent(url.pathname.slice('/media/shorts/'.length));
        await serveShort(req, res, shortsDir, name);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const configuredGb = Number(process.env.MAX_UPLOAD_GB);
        const maxBytes = configuredGb > 0 ? configuredGb * 1024 ** 3 : 4 * 1024 ** 3;
        const uploaded = await saveUpload(req, { url, uploadDir, maxBytes });
        sendJson(res, 201, uploaded);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/analyze') {
        const body = await readJson(req);
        const result = await analyze({ url: body.url, video: body.video, target: body.duration, count: body.count });
        sendJson(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/export') {
        const body = await readJson(req);
        if (body.approve !== true) {
          sendJson(res, 400, { error: 'Validation requise avant export.' });
          return;
        }
        const outputs = await exportVideo({
          plan: body.plan,
          video: body.video || body.plan?.video,
          outDir: shortsDir,
          quality: body.quality || '720',
        });
        sendJson(res, 200, { outputs });
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      sendJson(res, 500, { error: error.message });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`ClipFinder local : http://127.0.0.1:${port}`);
  });
}
