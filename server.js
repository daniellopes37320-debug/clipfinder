import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeVideo } from './lib/analyze.js';
import { exportClips, resolveExportOptions } from './lib/export.js';
import { saveUpload, listUploads, deleteUpload, resolveUpload } from './lib/upload.js';
import { listShorts, serveShort, deleteShort, createShortsZip, resolveShort } from './lib/shorts.js';
import { createLocalMetadata, generateVideoMetadata, generateVideoMetadataBatch } from './lib/metadata.js';
import { loadSettings, updateMistralApiKey, updateGeminiApiKey, setAiProvider, setAiModel } from './lib/settings.js';
import { getAiProvider, getAiModel, hasAiKey, testGeminiConnection, geminiCloudError, getAutomaticGeminiModel } from './lib/ai.js';
import { normalizePlanClips } from './lib/clips.js';
import { createVideoThumbnail } from './lib/thumbnails.js';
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

// In-memory plan storage (feature 5 removed from disk, kept in-memory for flow)
const activePlans = new Map();
const activeHistory = [];

function createStoredPlan(dir, { plan, uploadId, name }) {
  const id = randomBytes(8).toString('hex');
  const record = { id, uploadId, name: name || 'Plan', duration: plan.duration, clips: plan.clips, updatedAt: Date.now() };
  activePlans.set(id, record);
  return record;
}
function getStoredPlan(dir, id) {
  return activePlans.get(id);
}
function updateStoredPlan(dir, id, { clips, name }) {
  const plan = activePlans.get(id);
  if (!plan) return null;
  if (clips) plan.clips = clips;
  if (name) plan.name = name;
  plan.updatedAt = Date.now();
  return plan;
}
function deleteStoredPlan(dir, id) {
  activePlans.delete(id);
}
function listStoredPlans(dir) {
  return Array.from(activePlans.values());
}
function deletePlansForUpload(dir, uploadId) {
  for (const [id, plan] of activePlans.entries()) {
    if (plan.uploadId === uploadId) activePlans.delete(id);
  }
}
function planSummary(plan) {
  return { id: plan.id, name: plan.name, clipCount: plan.clips.length, updatedAt: plan.updatedAt };
}
function listHistory(p) {
  return activeHistory;
}
function appendHistory(p, entry) {
  activeHistory.push(entry);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}