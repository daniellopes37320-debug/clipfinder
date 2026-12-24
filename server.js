import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeVideo } from './lib/analyze.js';
import { exportClips, resolveBurnOptions, resolveExportOptions } from './lib/export.js';
import { saveUpload, listUploads, deleteUpload, resolveUpload } from './lib/upload.js';
import { listShorts, serveShort, deleteShort, createShortsZip, resolveShort } from './lib/shorts.js';
import { generateVideoMetadata, generateVideoMetadataBatch } from './lib/metadata.js';
import { loadSettings, updateMistralApiKey, updateGeminiApiKey, setAiProvider, setAiModel, getWhisperSettings, setWhisperSettings } from './lib/settings.js';
import { getAiProvider, getAiModel, hasAiKey, testGeminiConnection, geminiCloudError, getAutomaticGeminiModel } from './lib/ai.js';
import { normalizePlanClips } from './lib/clips.js';
import { createVideoThumbnail } from './lib/thumbnails.js';
import { createPlan as createStoredPlan, getPlan as getStoredPlan, listPlans as listStoredPlans, planSummary, updatePlan as updateStoredPlan, deletePlan as deleteStoredPlan, deletePlansForUpload } from './lib/plans.js';
import { createSubtitleFiles } from './lib/subtitles.js';
import { createBackup, restoreBackup } from './lib/backup.js';
import { appendHistory, listHistory } from './lib/history.js';
import { cacheAnalysis, clearAnalysisCache, createAnalysisKey, getCachedAnalysis } from './lib/analysis-cache.js';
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

async function readBinary(req, maxBytes = 50 * 1024 * 1024) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/zip') && !contentType.startsWith('application/octet-stream')) {
    req.resume();
    throw httpError(415, 'Content-Type application/zip requis.');
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw httpError(413, 'Archive trop volumineuse.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw httpError(413, 'Archive trop volumineuse.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function withCloudTimeout(operation, timeoutMs, subject) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const error = httpError(504, `Délai maximal atteint pour ${subject} (${Math.max(1, Math.round(timeoutMs / 1000))} s). Réessaie.`);
      error.publicMessage = error.message;
      error.expected = true;
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => operation(controller.signal)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createServer({
  analyze = analyzeVideo,
  exportVideo = exportClips,
  generateMetadata = generateVideoMetadata,
  generateMetadataBatch = generateVideoMetadataBatch,
  testConnection = testGeminiConnection,
  createThumbnail = createVideoThumbnail,
  updateSettings = updateMistralApiKey,
  updateGeminiSettings = updateGeminiApiKey,
  setProvider = setAiProvider,
  setModel = setAiModel,
  setWhisper = setWhisperSettings,
  uploadDir = path.join(root, 'tmp', 'uploads'),
  plansDir = path.join(path.dirname(uploadDir), 'plans'),
  shortsDir = path.join(root, 'shorts'),
  historyPath = path.join(path.dirname(shortsDir), 'tmp', 'history.json'),
  cachePath = path.join(path.dirname(plansDir), 'analysis-cache.json'),
  settingsPath = defaultSettingsPath,
  analysisTimeoutMs = 60000,
  connectionTimeoutMs = 30000,
  validateVideo,
  maxUploadBytes = Number(process.env.MAX_UPLOAD_GB) > 0 ? Number(process.env.MAX_UPLOAD_GB) * 1024 ** 3 : 4 * 1024 ** 3,
  maxUploads = Number(process.env.MAX_UPLOADS) > 0 ? Number(process.env.MAX_UPLOADS) : 20,
  maxTotalBytes = Number(process.env.MAX_TOTAL_UPLOAD_GB) > 0 ? Number(process.env.MAX_TOTAL_UPLOAD_GB) * 1024 ** 3 : 50 * 1024 ** 3,
} = {}) {
  const csrfToken = randomBytes(32).toString('hex');
  const exportRequests = new Map();
  const exportProgress = new Map();
  const cancelledExports = new Set();
  const uploadRequests = new Map();
  const cancelledUploads = new Set();
  const thumbnailCache = new Map();
  let exportInProgress = false;
  let activeExportController = null;
  let activeExportUploadId = null;
  let uploadInProgress = false;

  async function serveThumbnail(req, res, filePath, start) {
    const thumbnail = await createThumbnail(filePath, { start, cache: thumbnailCache });
    res.writeHead(200, {
      'content-type': thumbnail.contentType || 'image/jpeg',
      'content-length': thumbnail.data.length,
      'cache-control': 'private, max-age=3600',
    });
    res.end(req.method === 'HEAD' ? undefined : thumbnail.data);
  }

  function thumbnailStart(url) {
    const value = url.searchParams.get('start') || '0';
    const start = Number(value);
    if (!Number.isFinite(start) || start < 0 || start > 86400) throw httpError(400, 'Position de miniature invalide.');
    return start;
  }

  async function recordExport({ plan, exportPlan, quality, format, outputs, status, startedAt }) {
    const outputNames = (outputs || []).map((filePath) => path.basename(filePath));
    let sizeBytes = 0;
    for (const filePath of outputs || []) {
      try {
        sizeBytes += (await fs.stat(filePath)).size;
      } catch {}
    }
    const durationSeconds = exportPlan.clips.reduce((total, clip) => total + Math.max(0, Number(clip.end) - Number(clip.start)), 0);
    try {
      await appendHistory(historyPath, {
        createdAt: startedAt || Date.now(),
        planId: plan.id,
        planName: plan.name,
        clipCount: exportPlan.clips.length,
        quality,
        format,
        status,
        durationSeconds,
        sizeBytes,
        outputs: outputNames,
      });
    } catch {}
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
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/api/thumbnails/upload/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/thumbnails/upload/'.length));
        const video = await resolveUpload(uploadDir, id);
        await serveThumbnail(req, res, video.path, thumbnailStart(url));
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/api/thumbnails/short/')) {
        const name = decodeURIComponent(url.pathname.slice('/api/thumbnails/short/'.length));
        const filePath = await resolveShort(shortsDir, name);
        await serveThumbnail(req, res, filePath, thumbnailStart(url));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/backup') {
        const archive = await createBackup({ settingsPath, plansDir, historyPath, cachePath });
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="${archive.filename}"`,
          'content-length': archive.data.length,
          'cache-control': 'no-store',
        });
        res.end(archive.data);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/backup/restore') {
        const data = await readBinary(req);
        const result = await restoreBackup({ data, settingsPath, plansDir, historyPath, cachePath });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/history') {
        const history = await listHistory(historyPath);
        sendJson(res, 200, {
          history,
          summary: {
            exports: history.length,
            completed: history.filter((entry) => entry.status === 'completed').length,
            clips: history.reduce((total, entry) => total + entry.clipCount, 0),
            durationSeconds: history.reduce((total, entry) => total + entry.durationSeconds, 0),
            sizeBytes: history.reduce((total, entry) => total + entry.sizeBytes, 0),
          },
        });
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/cache') {
        await clearAnalysisCache(cachePath);
        sendJson(res, 200, { ok: true });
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
      if (req.method === 'GET' && url.pathname === '/api/plans') {
        const records = await listStoredPlans(plansDir);
        sendJson(res, 200, { plans: records.map(planSummary) });
        return;
      }
      if ((req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE') && url.pathname.startsWith('/api/plans/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/plans/'.length));
        if (req.method === 'GET') {
          const plan = await getStoredPlan(plansDir, id);
          if (!plan) throw httpError(404, 'Plan introuvable.');
          sendJson(res, 200, { plan });
          return;
        }
        if (req.method === 'DELETE') {
          await deleteStoredPlan(plansDir, id);
          sendJson(res, 200, { ok: true });
          return;
        }
        const body = await readJson(req);
        if (body.plan || body.video || (body.clips === undefined && body.name === undefined)) {
          throw httpError(400, 'Utilise clips ou name, sans chemin ni plan fourni par le navigateur.');
        }
        const plan = await updateStoredPlan(plansDir, id, { clips: body.clips, name: body.name });
        sendJson(res, 200, { plan });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/subtitles/export') {
        const body = await readJson(req);
        const format = body.format || 'srt';
        if (!['srt', 'vtt'].includes(format)) throw httpError(400, 'Format de sous-titres invalide. Utilise SRT ou VTT.');
        const plan = await getStoredPlan(plansDir, body.planId);
        if (!plan) throw httpError(404, 'Plan introuvable.');
        let exportPlan = plan;
        if (body.clips !== undefined) exportPlan = { ...plan, clips: normalizePlanClips(body.clips, { duration: plan.duration }) };
        if (body.clipIndexes !== undefined) {
          if (!Array.isArray(exportPlan.clips) || !Array.isArray(body.clipIndexes) || !body.clipIndexes.length) {
            throw httpError(400, 'Sélectionne au moins un clip.');
          }
          const indexes = body.clipIndexes;
          if (indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= exportPlan.clips.length) || new Set(indexes).size !== indexes.length) {
            throw httpError(400, 'Sélection de clips invalide.');
          }
          exportPlan = { ...exportPlan, clips: indexes.map((index) => exportPlan.clips[index]) };
        }
        sendJson(res, 200, { files: createSubtitleFiles(exportPlan, format) });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/settings') {
        sendJson(res, 200, {
          mistralConfigured: Boolean(process.env.MISTRAL_API_KEY),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
          geminiOnly: true,
          automaticGeminiModel: getAutomaticGeminiModel(),
          aiProvider: getAiProvider(),
          aiModel: getAiModel(),
          models: {
            mistral: getAiModel('mistral'),
            gemini: getAiModel('gemini'),
          },
          whisper: getWhisperSettings(),
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/whisper') {
        const body = await readJson(req);
        const values = {};
        for (const key of ['command', 'model', 'language', 'timeoutMs']) {
          if (Object.hasOwn(body, key)) values[key] = body[key];
        }
        const result = await setWhisper(settingsPath, values);
        sendJson(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings/test') {
        const body = await readJson(req);
        const requestedProvider = body.provider === undefined ? 'gemini' : body.provider;
        if (requestedProvider !== 'gemini') throw httpError(400, 'Le site utilise uniquement Gemini cloud.');
        const requestedModel = body.model === undefined || body.model === '' ? undefined : String(body.model).trim();
        if (requestedModel !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(requestedModel)) {
          throw httpError(400, 'Nom de modèle Gemini invalide.');
        }
        if (!hasAiKey('gemini')) throw httpError(401, 'Clé API Gemini absente. Enregistre-la puis réessaie.');
        try {
          const result = await withCloudTimeout((signal) => testConnection({
            provider: 'gemini',
            model: requestedModel,
            automaticModel: !requestedModel,
            signal,
          }), Number.isFinite(Number(connectionTimeoutMs)) && Number(connectionTimeoutMs) > 0 ? Number(connectionTimeoutMs) : 30000, 'test de connexion Gemini');
          sendJson(res, 200, {
            ok: true,
            provider: 'gemini',
            model: result?.model || getAutomaticGeminiModel(),
            message: 'Connexion Gemini réussie.',
          });
        } catch (error) {
          throw geminiCloudError(error);
        }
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
        if (exportInProgress && activeExportUploadId === id) {
          throw httpError(409, 'Impossible de supprimer la source pendant un export.');
        }
        await deleteUpload(uploadDir, id);
        await deletePlansForUpload(plansDir, id);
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
        if (body.subtitle !== undefined && typeof body.subtitle !== 'string') throw httpError(400, 'Contenu de sous-titres invalide.');
        if (typeof body.subtitle === 'string' && body.subtitle.length > 100000) throw httpError(413, 'Fichier de sous-titres trop volumineux.');
        const upload = await resolveUpload(uploadDir, body.uploadId);
        const cacheKey = await createAnalysisKey(upload, {
          url: body.url,
          target: body.duration,
          count: body.count,
          localTranscription: body.localTranscription === true,
          detectSilences: body.detectSilences === true,
          detectScenes: body.detectScenes === true,
          subtitle: body.subtitle || '',
        });
        const offline = body.offline === true;
        const cachedResult = await getCachedAnalysis(cachePath, cacheKey);
        let result = cachedResult && (cachedResult.mode === 'gemini' || cachedResult.plan?.mode === 'gemini') ? cachedResult : null;
        const cached = Boolean(result);
        if (!result && offline) throw httpError(404, 'Analyse absente du cache hors-ligne. Lance d’abord une analyse en ligne.');
        if (!result) {
          result = await withCloudTimeout((signal) => analyze({
            url: body.url,
            video: upload.path,
            uploadId: upload.id,
            target: body.duration,
            count: body.count,
            localTranscription: body.localTranscription === true,
            detectSilences: body.detectSilences === true,
            detectScenes: body.detectScenes === true,
            subtitle: body.subtitle || '',
            subtitleName: typeof body.subtitleName === 'string' ? body.subtitleName.slice(0, 200) : '',
            cloudOnly: true,
            signal,
          }), Number.isFinite(Number(analysisTimeoutMs)) && Number(analysisTimeoutMs) > 0 ? Number(analysisTimeoutMs) : 60000, 'analyse cloud');
          if (!result.plan || !Array.isArray(result.plan.clips)) throw httpError(502, 'Réponse d’analyse invalide.');
          if (!result.retryable && result.mode === 'gemini') await cacheAnalysis(cachePath, cacheKey, result).catch(() => {});
        }
        if (!result.plan || !Array.isArray(result.plan.clips)) throw httpError(502, 'Réponse d’analyse invalide.');
        await resolveUpload(uploadDir, upload.id);
        const savedPlan = await createStoredPlan(plansDir, { plan: result.plan, uploadId: upload.id, name: upload.name });
        const planId = savedPlan.id;
        const notice = cached ? `${result.notice ? `${result.notice} ` : ''}Analyse Gemini récupérée du cache local.` : result.notice;
        sendJson(res, 200, {
          planId,
          mode: result.mode,
          clips: result.clips,
          notice,
          retryable: result.retryable === true,
          duration: result.plan.duration,
          transcriptionMode: result.transcriptionMode || result.plan.transcription || 'none',
          cached,
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/metadata/batch') {
        const body = await readJson(req);
        if (!Array.isArray(body.clips) || body.clips.length < 1 || body.clips.length > 6) {
          throw httpError(400, 'Sélectionne entre 1 et 6 clips pour les métadonnées groupées.');
        }
        const clips = body.clips.map((clip, index) => {
          const excerpt = String(clip?.excerpt || clip?.text || '').trim();
          if (!excerpt) throw httpError(400, `Clip ${index + 1} : extrait requis pour générer les métadonnées.`);
          if (excerpt.length > 20000) throw httpError(413, `Clip ${index + 1} : extrait trop long.`);
          return {
            excerpt,
            fallbackTitle: typeof clip?.title === 'string' ? clip.title.slice(0, 200) : '',
          };
        });
        const result = await generateMetadataBatch({ clips, cloudOnly: true });
        sendJson(res, 200, result);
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
          cloudOnly: true,
        });
        sendJson(res, 200, result);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/export/status') {
        const requestId = url.searchParams.get('requestId') || '';
        const progress = exportProgress.get(requestId);
        if (!progress) throw httpError(404, 'Progression d’export introuvable.');
        sendJson(res, 200, { progress });
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/export') {
        const requestId = url.searchParams.get('requestId');
        if (!requestId) throw httpError(400, 'Identifiant d’export requis.');
        const controller = exportRequests.get(requestId);
        cancelledExports.add(requestId);
        if (cancelledExports.size > 100) cancelledExports.delete(cancelledExports.values().next().value);
        if (controller) controller.abort();
        const progress = exportProgress.get(requestId);
        if (progress) exportProgress.set(requestId, { ...progress, status: 'cancelled' });
        sendJson(res, 200, { cancelled: true, pending: !controller });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/export') {
        const body = await readJson(req);
        if (body.approve !== true) throw httpError(400, 'Validation requise avant export.');
        if (body.plan || body.video) throw httpError(400, 'Utilise planId, sans plan ni chemin fourni par le navigateur.');
        resolveExportOptions(body.quality || '720', body.format || '9:16');
        if (body.burnSubtitles === true) resolveBurnOptions({ fontName: body.fontName, fontSize: body.fontSize });
        const requestId = typeof body.requestId === 'string' ? body.requestId : '';
        if (!/^[\w-]{1,80}$/.test(requestId)) throw httpError(400, 'Identifiant de requête d’export invalide.');
        if (cancelledExports.has(requestId)) {
          cancelledExports.delete(requestId);
          throw httpError(409, 'Export annulé.');
        }
        const plan = await getStoredPlan(plansDir, body.planId);
        if (!plan) throw httpError(404, 'Plan introuvable.');
        let exportPlan = plan;
        if (body.clips !== undefined) {
          exportPlan = { ...plan, clips: normalizePlanClips(body.clips, { duration: plan.duration }) };
        }
        if (body.clipIndexes !== undefined) {
          if (!Array.isArray(exportPlan.clips) || !Array.isArray(body.clipIndexes) || body.clipIndexes.length === 0) {
            throw httpError(400, 'Sélectionne au moins un clip à exporter.');
          }
          const indexes = body.clipIndexes;
          if (indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= exportPlan.clips.length) || new Set(indexes).size !== indexes.length) {
            throw httpError(400, 'Sélection de clips invalide.');
          }
          exportPlan = { ...exportPlan, clips: indexes.map((index) => exportPlan.clips[index]) };
        }
        const upload = await resolveUpload(uploadDir, plan.uploadId);
        if (exportInProgress) throw httpError(409, 'Un export est déjà en cours.');
        exportInProgress = true;
        activeExportUploadId = plan.uploadId;
        const controller = new AbortController();
        activeExportController = controller;
        exportRequests.set(requestId, controller);
        exportProgress.set(requestId, { requestId, status: 'running', completed: 0, total: exportPlan.clips.length, current: 0, name: null });
        const exportStartedAt = Date.now();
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
            format: body.format || '9:16',
            burnSubtitles: body.burnSubtitles === true,
            fontName: body.fontName,
            fontSize: body.fontSize,
            signal: controller.signal,
            onProgress: (progress) => {
              exportProgress.set(requestId, { ...progress, requestId, status: 'running' });
            },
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
          exportProgress.set(requestId, {
            ...(exportProgress.get(requestId) || {}),
            requestId,
            status: 'completed',
            completed: outputs.length,
            total: exportPlan.clips.length,
          });
          await recordExport({
            plan,
            exportPlan,
            quality: body.quality || '720',
            format: body.format || '9:16',
            outputs: outputPaths,
            status: 'completed',
            startedAt: exportStartedAt,
          });
          sendJson(res, 200, { outputs });
        } catch (error) {
          await recordExport({
            plan,
            exportPlan,
            quality: body.quality || '720',
            format: body.format || '9:16',
            outputs: error.partialOutputs || [],
            status: controller.signal.aborted || error.statusCode === 409 ? 'cancelled' : 'error',
            startedAt: exportStartedAt,
          });
          exportProgress.set(requestId, {
            ...(exportProgress.get(requestId) || { requestId }),
            status: 'error',
            partial: error.partialOutputs?.length || 0,
          });
          throw error;
        } finally {
          exportInProgress = false;
          exportRequests.delete(requestId);
          cancelledExports.delete(requestId);
          if (activeExportController === controller) {
            activeExportController = null;
            activeExportUploadId = null;
          }
          if (exportProgress.size > 100) exportProgress.delete(exportProgress.keys().next().value);
        }
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const { statusCode, message } = publicError(error);
      if (statusCode >= 500 && !error?.expected) console.error(error);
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
