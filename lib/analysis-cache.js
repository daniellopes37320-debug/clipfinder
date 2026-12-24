import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { httpError } from './errors.js';

const CACHE_LIMIT = 100;
const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
let mutation = Promise.resolve();

function serialize(operation) {
  const result = mutation.then(operation, operation);
  mutation = result.catch(() => {});
  return result;
}

function normalizeResult(result) {
  if (!result || !result.plan || !Array.isArray(result.plan.clips) || !Array.isArray(result.clips)) return null;
  const plan = { ...result.plan };
  delete plan.video;
  return {
    plan,
    mode: typeof result.mode === 'string' ? result.mode : 'local',
    clips: result.clips,
    notice: typeof result.notice === 'string' ? result.notice : '',
    retryable: result.retryable === true,
    transcriptionMode: typeof result.transcriptionMode === 'string' ? result.transcriptionMode : 'none',
  };
}

async function readEntries(filePath) {
  try {
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    if (!Array.isArray(data)) return [];
    const now = Date.now();
    return data.filter((entry) => entry && typeof entry.key === 'string' && /^[a-f0-9]{64}$/.test(entry.key) && Number(entry.createdAt) > now - CACHE_MAX_AGE && normalizeResult(entry.result)).slice(0, CACHE_LIMIT);
  } catch {
    return [];
  }
}

async function writeEntries(filePath, entries) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(entries, null, 2)}\n`, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, filePath);
  } catch {
    await fs.unlink(temporaryPath).catch(() => {});
    throw httpError(500, 'Impossible d’enregistrer le cache d’analyses.');
  }
}

export async function listAnalysisCache(filePath) {
  return readEntries(filePath);
}

export async function createAnalysisKey(upload, options = {}) {
  const stat = await fs.stat(upload.path);
  const subtitleHash = createHash('sha256').update(String(options.subtitle || '')).digest('hex');
  return createHash('sha256').update(JSON.stringify({
    uploadId: upload.id,
    size: stat.size,
    modifiedAt: stat.mtimeMs,
    url: String(options.url || ''),
    target: Number(options.target) || 40,
    count: Number(options.count) || 3,
    localTranscription: options.localTranscription === true,
    detectSilences: options.detectSilences === true,
    detectScenes: options.detectScenes === true,
    subtitleHash,
  })).digest('hex');
}

export async function getCachedAnalysis(filePath, key) {
  if (!/^[a-f0-9]{64}$/.test(String(key || ''))) return null;
  const entries = await readEntries(filePath);
  const entry = entries.find((item) => item.key === key);
  return entry ? normalizeResult(entry.result) : null;
}

export async function cacheAnalysis(filePath, key, result) {
  if (!/^[a-f0-9]{64}$/.test(String(key || ''))) throw httpError(400, 'Clé de cache invalide.');
  const normalized = normalizeResult(result);
  if (!normalized) return null;
  return serialize(async () => {
    const entries = await readEntries(filePath);
    entries.unshift({ key, createdAt: Date.now(), result: normalized });
    await writeEntries(filePath, entries.slice(0, CACHE_LIMIT));
    return normalized;
  });
}

export async function replaceAnalysisCache(filePath, entries) {
  if (!Array.isArray(entries) || entries.length > CACHE_LIMIT) throw httpError(400, 'Cache d’analyses invalide.');
  return serialize(async () => {
    const normalized = entries.map((entry) => ({
      key: String(entry?.key || ''),
      createdAt: Number(entry?.createdAt) || Date.now(),
      result: normalizeResult(entry?.result),
    })).filter((entry) => /^[a-f0-9]{64}$/.test(entry.key) && entry.result);
    await writeEntries(filePath, normalized);
    return normalized;
  });
}

export async function clearAnalysisCache(filePath) {
  return serialize(async () => writeEntries(filePath, []));
}
