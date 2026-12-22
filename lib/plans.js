import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { httpError } from './errors.js';
import { normalizePlanClips } from './clips.js';

const ID_PATTERN = /^[a-f0-9]{32}$/;
const MAX_PLANS = 50;

function cleanName(value, fallback = 'Plan de clips') {
  const name = typeof value === 'string' ? value.trim() : '';
  return (name || fallback).slice(0, 200);
}

function assertId(id) {
  if (!ID_PATTERN.test(String(id || ''))) throw httpError(400, 'Identifiant de plan invalide.');
}

function sanitizeRecord(record) {
  if (!record || typeof record !== 'object' || !ID_PATTERN.test(record.id) || typeof record.uploadId !== 'string') {
    throw httpError(500, 'Plan local illisible.');
  }
  const clips = normalizePlanClips(record.clips, { duration: record.duration });
  return {
    id: record.id,
    uploadId: record.uploadId,
    name: cleanName(record.name, `Plan ${record.id.slice(0, 6)}`),
    createdAt: Number(record.createdAt) || Date.now(),
    updatedAt: Number(record.updatedAt) || Number(record.createdAt) || Date.now(),
    duration: Number(record.duration) || null,
    width: Number(record.width) || null,
    height: Number(record.height) || null,
    targetDuration: Number(record.targetDuration) || null,
    mode: typeof record.mode === 'string' ? record.mode : 'local',
    ...(record.transcription ? { transcription: record.transcription } : {}),
    ...(record.subtitleFormat ? { subtitleFormat: record.subtitleFormat } : {}),
    ...(record.videoId ? { videoId: record.videoId } : {}),
    clips,
  };
}

async function writeRecord(directory, record) {
  await fs.mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, `.${record.id}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, path.join(directory, `${record.id}.json`));
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw httpError(500, 'Impossible d’enregistrer le plan local.');
  }
}

async function readRecord(directory, id) {
  assertId(id);
  try {
    const record = JSON.parse(await fs.readFile(path.join(directory, `${id}.json`), 'utf8'));
    return sanitizeRecord(record);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error.statusCode) throw error;
    throw httpError(500, 'Plan local illisible.');
  }
}

export function planSummary(record) {
  return {
    id: record.id,
    uploadId: record.uploadId,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    duration: record.duration,
    mode: record.mode,
    transcription: record.transcription || 'none',
    clipCount: record.clips.length,
  };
}

export async function listPlans(directory) {
  await fs.mkdir(directory, { recursive: true });
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-f0-9]{32}\.json$/.test(entry.name)) continue;
    try {
      records.push(await readRecord(directory, path.basename(entry.name, '.json')));
    } catch {}
  }
  return records.sort((a, b) => b.updatedAt - a.updatedAt);
}

async function trimPlans(directory, keepId) {
  const records = await listPlans(directory);
  const excess = records.filter((record) => record.id !== keepId).sort((a, b) => a.updatedAt - b.updatedAt);
  const removeCount = Math.max(0, records.length - MAX_PLANS);
  for (const record of excess.slice(0, removeCount)) await fs.unlink(path.join(directory, `${record.id}.json`)).catch(() => {});
}

export async function createPlan(directory, { plan, uploadId, name } = {}) {
  if (!plan || typeof uploadId !== 'string' || !uploadId) throw httpError(400, 'Plan ou vidéo source requis.');
  const id = randomBytes(16).toString('hex');
  const now = Date.now();
  const record = sanitizeRecord({
    id,
    uploadId,
    name: cleanName(name, `Plan ${id.slice(0, 6)}`),
    createdAt: now,
    updatedAt: now,
    duration: plan.duration,
    width: plan.width,
    height: plan.height,
    targetDuration: plan.targetDuration,
    mode: plan.mode,
    transcription: plan.transcription,
    subtitleFormat: plan.subtitleFormat,
    videoId: plan.videoId,
    clips: normalizePlanClips(plan.clips, { duration: plan.duration }),
  });
  await writeRecord(directory, record);
  await trimPlans(directory, id);
  return record;
}

export async function getPlan(directory, id) {
  return readRecord(directory, id);
}

export async function updatePlan(directory, id, { clips, name } = {}) {
  const record = await readRecord(directory, id);
  if (!record) throw httpError(404, 'Plan introuvable.');
  if (clips !== undefined) record.clips = normalizePlanClips(clips, { duration: record.duration });
  if (name !== undefined) record.name = cleanName(name, record.name);
  record.updatedAt = Date.now();
  const sanitized = sanitizeRecord(record);
  await writeRecord(directory, sanitized);
  return sanitized;
}

export async function deletePlan(directory, id) {
  assertId(id);
  const record = await readRecord(directory, id);
  if (!record) throw httpError(404, 'Plan introuvable.');
  await fs.unlink(path.join(directory, `${id}.json`));
  return { id };
}

export function validatePlanRecord(record) {
  return sanitizeRecord(record);
}

export async function restorePlan(directory, record) {
  const sanitized = sanitizeRecord(record);
  await writeRecord(directory, sanitized);
  await trimPlans(directory, sanitized.id);
  return sanitized;
}

export async function deletePlansForUpload(directory, uploadId) {
  const records = await listPlans(directory);
  for (const record of records.filter((item) => item.uploadId === uploadId)) {
    await fs.unlink(path.join(directory, `${record.id}.json`)).catch(() => {});
  }
}
