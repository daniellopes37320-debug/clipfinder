import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { httpError } from './errors.js';

const HISTORY_LIMIT = 200;
const OUTPUT_PATTERN = /^short-(?:\d+|[a-f0-9]{16}-\d+)\.mp4$/;
let mutation = Promise.resolve();

function serialize(operation) {
  const result = mutation.then(operation, operation);
  mutation = result.catch(() => {});
  return result;
}

function normalizeEntry(entry) {
  const createdAt = Number(entry?.createdAt);
  const clipCount = Number(entry?.clipCount);
  const durationSeconds = Number(entry?.durationSeconds);
  const sizeBytes = Number(entry?.sizeBytes);
  const status = ['completed', 'cancelled', 'error'].includes(entry?.status) ? entry.status : 'error';
  return {
    id: typeof entry?.id === 'string' && /^[a-f0-9]{16}$/.test(entry.id) ? entry.id : randomBytes(8).toString('hex'),
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
    planId: typeof entry?.planId === 'string' ? entry.planId.slice(0, 100) : '',
    planName: typeof entry?.planName === 'string' && entry.planName.trim() ? entry.planName.trim().slice(0, 200) : 'Export',
    clipCount: Number.isInteger(clipCount) && clipCount > 0 ? Math.min(6, clipCount) : 1,
    quality: String(entry?.quality) === '1080' ? '1080' : '720',
    format: ['9:16', '1:1', '16:9'].includes(entry?.format) ? entry.format : '9:16',
    status,
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? Math.round(durationSeconds * 100) / 100 : 0,
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? Math.round(sizeBytes) : 0,
    outputs: Array.isArray(entry?.outputs) ? entry.outputs.filter((name) => typeof name === 'string' && OUTPUT_PATTERN.test(name)).slice(0, 6) : [],
  };
}

async function writeHistory(filePath, entries) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(entries, null, 2)}\n`, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, filePath);
  } catch {
    await fs.unlink(temporaryPath).catch(() => {});
    throw httpError(500, 'Impossible d’enregistrer l’historique.');
  }
}

export async function listHistory(filePath) {
  try {
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    if (!Array.isArray(data)) return [];
    return data.map(normalizeEntry).sort((a, b) => b.createdAt - a.createdAt).slice(0, HISTORY_LIMIT);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    return [];
  }
}

export async function appendHistory(filePath, entry) {
  return serialize(async () => {
    const entries = await listHistory(filePath);
    const record = normalizeEntry(entry);
    entries.unshift(record);
    await writeHistory(filePath, entries.slice(0, HISTORY_LIMIT));
    return record;
  });
}

export async function replaceHistory(filePath, entries) {
  if (!Array.isArray(entries) || entries.length > HISTORY_LIMIT) throw httpError(400, 'Historique invalide.');
  return serialize(async () => {
    const normalized = entries.map(normalizeEntry);
    await writeHistory(filePath, normalized);
    return normalized;
  });
}
