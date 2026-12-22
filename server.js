import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeVideo } from './lib/analyze.js';
import { exportClips } from './lib/export.js';
import { saveUpload, listUploads, deleteUpload, resolveUpload } from './lib/upload.js';
import { listShorts, serveShort, deleteShort, createShortsZip } from './lib/shorts.js';
import { generateVideoMetadata } from './lib/metadata.js';
import { loadSettings, updateMistralApiKey, updateGeminiApiKey, setAiProvider, setAiModel } from './lib/settings.js';
import { getAiProvider, getAiModel } from './lib/ai.js';
import { serveMedia } from './lib/media.js';
import { httpError, publicError } from './lib/errors.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(root, 'public', 'index.html');
const defaultSettingsPath = path.join(root, 'tmp', 'settings.json');
const JSON_BODY_LIMIT = 200000;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const CONTENT_TYPES = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/mp4',
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    req.resume();
    throw httpError(415, 'Content-Type application/json requis.');
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > JSON_BODY_LIMIT) {
    req.resume();
    throw httpError(413, 'Corps de requête trop volumineux.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > JSON_BODY_LIMIT) throw httpError(413, 'Corps de requête trop volumineux.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw httpError(400, 'JSON invalide.');
  }
}

function validateRequest(req) {
  const host = req.headers.host || '';
  let hostname = '';
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    throw httpError(403, 'Hôte de requête invalide.');
  }
  if (!LOCAL_HOSTS.has(hostname)) throw httpError(403, 'Hôte non autorisé.');
  if (req.headers.origin) {
    try {
      const origin = new URL(req.headers.origin);
      if (origin.host.toLowerCase() !== host.toLowerCase()) throw new Error('Origin différent');
    } catch {
      throw httpError(403, 'Origine de requête non autorisée.');
    }
  }
}

function contentTypeFor(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

export function createServer({
  analyze = analyzeVideo,
  exportVideo = exportClips,
  generateMetadata = generateVideoMetadata,
  updateSettings = updateMistralApiKey,
  updateGeminiSettings = updateGeminiApiKey,
  setProvider = setAiProvider,
  setModel = setAiModel,
  uploadDir = path.join(root, 'tmp', 'uploads'),
  shortsDir = path.join(root, 'shorts'),
  settingsPath = defaultSettingsPath,
  validateVideo,
  maxUploadBytes = Number(process.env.MAX_UPLOAD_GB) > 0 ? Number(process.env.MAX_UPLOAD_GB) * 1024 ** 3 : 4 * 1024 ** 3,
  maxUploads = Number(process.env.MAX_UPLOADS) > 0 ? Number(process.env.MAX_UPLOADS) : 20,
  maxTotalBytes = Number(process.env.MAX_TOTAL_UPLOAD_GB) > 0 ? Number(process.env.MAX_TOTAL_UPLOAD_GB) * 1024 ** 3 : 50 * 1024 ** 3,
} = {}) {
  const csrfToken = randomBytes(32).toString('hex');
  const plans = new Map();
  const exportRequests = new Map();
  const cancelledExports = new Set();
  const uploadRequests = new Map();
  const cancelledUploads = new Set();
  let exportInProgress = false;
  let activeExportController = null;
  let uploadInProgress = false;

  function savePlan(plan, uploadId) {
    const planId = randomBytes(16).toString('hex');
    const safePlan = { ...plan, uploadId, createdAt: Date.now() };
    delete safePlan.video;
    plans.set(planId, safePlan);
    if (plans.size > 20) plans.delete(plans.keys().next().value);
    return planId;
  }

  return http.createServer(async (req, res) => {
    try {
      validateRequest(req);
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method)) {
        if (req.headers['x-clipfinder-token'] !== csrfToken) throw httpError(403, 'Token de sécurité manquant ou invalide.');
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const html = await fs.readFile(htmlPath, 'utf8');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/session') {
        sendJson(res, 200, { csrfToken });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/shorts') {
        sendJson(res, 200, { shorts: await listShorts(shortsDir) });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/shorts/download') {
        const archive = await createShortsZip(shortsDir);
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="${archive.filename}"`,
          'content-length': archive.data.length,
          'cache-control': 'no-store',
        });
        res.end(archive.data);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/uploads') {
        sendJson(res, 200, { videos: await listUploads(uploadDir) });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/settings') {
        sendJson(res, 200, {
          mistralConfigured: Boolean(process.env.MISTRAL_API_KEY),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
          aiProvider: getAiProvider(),
          aiModel: getAiModel(),
          models: {
            mistral: getAiModel('mistral'),
            gemini: getAiModel('gemini'),
          },
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/mistral') {
        const body = await readJson(req);
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        if (!apiKey) throw httpError(400, 'Colle une clé API Mistral valide.');
        if (apiKey.length > 200 || /[\r\n]/.test(apiKey)) throw httpError(400, 'Clé API Mistral invalide.');
        const { persistent } = await updateSettings(settingsPath, apiKey);
        sendJson(res, 200, { mistralConfigured: true, persistent });
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/settings/mistral') {
        const { persistent } = await updateSettings(settingsPath, '');
        sendJson(res, 200, { mistralConfigured: false, persistent });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/gemini') {
        const body = await readJson(req);
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        if (!apiKey) throw httpError(400, 'Colle une clé API Gemini valide.');
        if (apiKey.length > 200 || /[\r\n]/.test(apiKey)) throw httpError(400, 'Clé API Gemini invalide.');
        const { persistent } = await updateGeminiSettings(settingsPath, apiKey);
        sendJson(res, 200, { geminiConfigured: true, persistent, aiProvider: getAiProvider() });
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/settings/gemini') {
        const { persistent } = await updateGeminiSettings(settingsPath, '');
        sendJson(res, 200, { geminiConfigured: false, persistent, aiProvider: getAiProvider() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/model') {
        const body = await readJson(req);
        const result = await setModel(settingsPath, body.provider, body.model);
        sendJson(res, 200, { aiProvider: result.provider, model: result.model, aiModel: getAiModel(result.provider) });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/provider') {
        const body = await readJson(req);
        const result = await setProvider(settingsPath, body.provider);
        sendJson(res, 200, { aiProvider: result.provider });
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/media/uploads/')) {
        const id = decodeURIComponent(url.pathname.slice('/media/uploads/'.length));
        const video = await resolveUpload(uploadDir, id);
        await serveMedia(req, res, video.path, contentTypeFor(video.path));
        return;
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/uploads/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/uploads/'.length));
        if (exportInProgress && [...plans.values()].some((plan) => plan.uploadId === id)) {
          throw httpError(409, 'Impossible de supprimer la source pendant un export.');
        }
        await deleteUpload(uploadDir, id);
        for (const [planId, plan] of plans) if (plan.uploadId === id) plans.delete(planId);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/shorts/')) {
        const name = decodeURIComponent(url.pathname.slice('/api/shorts/'.length));
        await deleteShort(shortsDir, name);
        sendJson(res, 200, { ok: true });
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/media/shorts/')) {
        const name = decodeURIComponent(url.pathname.slice('/media/shorts/'.length));
        await serveShort(req, res, shortsDir, name);
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/upload') {
        const requestId = url.searchParams.get('requestId');
        if (!requestId) throw httpError(400, 'Identifiant d’upload requis.');
        const controller = uploadRequests.get(requestId);
        cancelledUploads.add(requestId);
        if (cancelledUploads.size > 100) cancelledUploads.delete(cancelledUploads.values().next().value);
        if (controller) controller.abort();
        sendJson(res, 200, { cancelled: true, pending: !controller });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const requestId = url.searchParams.get('requestId') || randomBytes(16).toString('hex');
        if (!/^[\w-]{1,80}$/.test(requestId)) throw httpError(400, 'Identifiant d’upload invalide.');
        if (cancelledUploads.has(requestId)) {
          cancelledUploads.delete(requestId);
          req.resume();
          throw httpError(409, 'Import annulé.');
        }
        if (uploadInProgress) {
          req.resume();
          throw httpError(409, 'Un import est déjà en cours.');
        }
        uploadInProgress = true;
        const controller = new AbortController();
        uploadRequests.set(requestId, controller);
        const onAborted = () => controller.abort();
        const onClose = () => {
          if (!res.writableEnded) controller.abort();
        };
        req.on('aborted', onAborted);
        res.on('close', onClose);
        try {
          if (cancelledUploads.has(requestId)) {
            cancelledUploads.delete(requestId);
            controller.abort();
            throw httpError(409, 'Import annulé.');
          }
          const uploaded = await saveUpload(req, {
            url,
            uploadDir,
            maxBytes: maxUploadBytes,
            maxUploads,
            maxTotalBytes,
            validateVideo,
            signal: controller.signal,
          });
          sendJson(res, 201, uploaded);
        } finally {
          req.off('aborted', onAborted);
          res.off('close', onClose);
          uploadRequests.delete(requestId);
          cancelledUploads.delete(requestId);
          uploadInProgress = false;
        }
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/analyze') {
        const body = await readJson(req);
        if (body.video || body.plan) throw httpError(400, 'Utilise uploadId, sans chemin ni plan fourni par le navigateur.');
        const upload = await resolveUpload(uploadDir, body.uploadId);
        const result = await analyze({
          url: body.url,
          video: upload.path,
          uploadId: upload.id,
          target: body.duration,
          count: body.count,
        });
        if (!result.plan || !Array.isArray(result.plan.clips)) throw httpError(502, 'Réponse d’analyse invalide.');
        await resolveUpload(uploadDir, upload.id);
        const planId = savePlan(result.plan, upload.id);
        sendJson(res, 200, { planId, mode: result.mode, clips: result.clips, notice: result.notice, retryable: result.retryable === true });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/metadata') {
        const body = await readJson(req);
        const excerpt = String(body.excerpt || body.text || '').trim();
        if (!excerpt) throw httpError(400, 'Extrait requis pour générer les métadonnées.');
        if (excerpt.length > 20000) throw httpError(413, 'Extrait trop long.');
        const result = await generateMetadata({
          excerpt,
          fallbackTitle: typeof body.title === 'string' ? body.title.slice(0, 200) : '',
        });
        sendJson(res, 200, result);
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/export') {
        const requestId = url.searchParams.get('requestId');
        if (!requestId) throw httpError(400, 'Identifiant d’export requis.');
        const controller = exportRequests.get(requestId);
        cancelledExports.add(requestId);
        if (cancelledExports.size > 100) cancelledExports.delete(cancelledExports.values().next().value);
        if (controller) controller.abort();
        sendJson(res, 200, { cancelled: true, pending: !controller });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/export') {
        const body = await readJson(req);
        if (body.approve !== true) throw httpError(400, 'Validation requise avant export.');
        if (body.plan || body.video) throw httpError(400, 'Utilise planId, sans plan ni chemin fourni par le navigateur.');
        const requestId = typeof body.requestId === 'string' ? body.requestId : '';
        if (!/^[\w-]{1,80}$/.test(requestId)) throw httpError(400, 'Identifiant de requête d’export invalide.');
        if (cancelledExports.has(requestId)) {
          cancelledExports.delete(requestId);
          throw httpError(409, 'Export annulé.');
        }
        const plan = plans.get(body.planId);
        if (!plan || Date.now() - plan.createdAt > 30 * 60 * 1000) {
          plans.delete(body.planId);
          throw httpError(404, 'Plan introuvable ou expiré.');
        }
        let exportPlan = plan;
        if (body.clipIndexes !== undefined) {
          if (!Array.isArray(plan.clips) || !Array.isArray(body.clipIndexes) || body.clipIndexes.length === 0) {
            throw httpError(400, 'Sélectionne au moins un clip à exporter.');
          }
          const indexes = body.clipIndexes;
          if (indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= plan.clips.length) || new Set(indexes).size !== indexes.length) {
            throw httpError(400, 'Sélection de clips invalide.');
          }
          exportPlan = { ...plan, clips: indexes.map((index) => plan.clips[index]) };
        }
        const upload = await resolveUpload(uploadDir, plan.uploadId);
        if (exportInProgress) throw httpError(409, 'Un export est déjà en cours.');
        exportInProgress = true;
        const controller = new AbortController();
        activeExportController = controller;
        exportRequests.set(requestId, controller);
        try {
          if (cancelledExports.has(requestId)) {
            cancelledExports.delete(requestId);
            controller.abort();
            throw httpError(409, 'Export annulé.');
          }
          const outputPaths = await exportVideo({
            plan: exportPlan,
            video: upload.path,
            outDir: shortsDir,
            quality: body.quality || '720',
            signal: controller.signal,
          });
          if (!Array.isArray(outputPaths)) throw httpError(502, 'Réponse d’export invalide.');
          const outputs = outputPaths.map((filePath) => {
            const resolved = path.resolve(filePath);
            const name = path.basename(resolved);
            if (path.dirname(resolved) !== path.resolve(shortsDir) || !/^short-(?:\d+|[a-f0-9]{16}-\d+)\.mp4$/.test(name)) {
              throw httpError(502, 'Chemin de sortie d’export invalide.');
            }
            return { name, url: `/media/shorts/${name}` };
          });
          sendJson(res, 200, { outputs });
        } finally {
          exportInProgress = false;
          exportRequests.delete(requestId);
          cancelledExports.delete(requestId);
          if (activeExportController === controller) activeExportController = null;
        }
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const { statusCode, message } = publicError(error);
      if (statusCode >= 500) console.error(error);
      if (res.destroyed) return;
      if (!res.headersSent) sendJson(res, statusCode, { error: message });
      else if (!res.writableEnded) res.end();
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    await loadSettings(defaultSettingsPath);
  } catch (error) {
    console.error(error.message);
  }
  const port = Number(process.env.PORT) || 3000;
  const server = createServer({ settingsPath: defaultSettingsPath });
  server.listen(port, '127.0.0.1', () => {
    console.log(`ClipFinder local : http://127.0.0.1:${port}`);
  });
}
