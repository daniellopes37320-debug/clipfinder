import fs from 'node:fs/promises';
import { createZip, readZip } from './zip.js';
import { listPlans, restorePlan, validatePlanRecord } from './plans.js';
import { listHistory, replaceHistory } from './history.js';
import { listAnalysisCache, replaceAnalysisCache } from './analysis-cache.js';
import { restoreSettings, sanitizeSettingsForBackup } from './settings.js';
import { httpError } from './errors.js';

async function readJsonIfPresent(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw httpError(500, 'Un fichier de sauvegarde local est illisible.');
  }
}

function jsonEntry(name, value) {
  return { name, data: Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8') };
}

function parseEntry(entries, name, fallback) {
  const entry = entries.find((item) => item.name === name);
  if (!entry) return fallback;
  try {
    return JSON.parse(entry.data.toString('utf8'));
  } catch {
    throw httpError(400, `Entrée de sauvegarde invalide : ${name}.`);
  }
}

export async function createBackup({ settingsPath, plansDir, historyPath, cachePath }) {
  const settings = await readJsonIfPresent(settingsPath, {});
  const plans = await listPlans(plansDir);
  const history = await listHistory(historyPath);
  const cache = await listAnalysisCache(cachePath);
  const entries = [
    jsonEntry('settings.json', sanitizeSettingsForBackup(settings)),
    ...plans.map((plan) => jsonEntry(`plans/${plan.id}.json`, plan)),
    jsonEntry('history.json', history),
    jsonEntry('cache.json', cache),
  ];
  entries.push(jsonEntry('manifest.json', {
    version: 1,
    createdAt: new Date().toISOString(),
    plans: plans.length,
    history: history.length,
    cache: cache.length,
    secretsExcluded: true,
  }));
  return {
    filename: `clipfinder-backup-${new Date().toISOString().slice(0, 10)}.zip`,
    data: createZip(entries),
  };
}

export async function restoreBackup({ data, settingsPath, plansDir, historyPath, cachePath }) {
  let entries;
  try {
    entries = readZip(data);
  } catch {
    throw httpError(400, 'Archive de sauvegarde invalide.');
  }
  const names = new Set();
  for (const entry of entries) {
    if (names.has(entry.name)) throw httpError(400, 'Entrée dupliquée dans l’archive.');
    names.add(entry.name);
    if (!['settings.json', 'manifest.json', 'history.json', 'cache.json'].includes(entry.name) && !/^plans\/[a-f0-9]{32}\.json$/.test(entry.name)) {
      throw httpError(400, `Entrée non autorisée dans l’archive : ${entry.name}.`);
    }
  }
  const manifest = parseEntry(entries, 'manifest.json', null);
  if (!manifest || manifest.version !== 1 || manifest.secretsExcluded !== true) throw httpError(400, 'Manifeste de sauvegarde invalide.');
  const settings = parseEntry(entries, 'settings.json', {});
  const history = parseEntry(entries, 'history.json', []);
  const cache = parseEntry(entries, 'cache.json', []);
  if (!Array.isArray(history) || !Array.isArray(cache)) throw httpError(400, 'Historique ou cache de sauvegarde invalide.');
  const plans = entries.filter((entry) => entry.name.startsWith('plans/')).map((entry) => {
    const record = parseEntry(entries, entry.name, null);
    if (!record || record.id !== entry.name.slice('plans/'.length, -'.json'.length)) throw httpError(400, 'Plan de sauvegarde invalide.');
    try {
      return validatePlanRecord(record);
    } catch {
      throw httpError(400, 'Plan de sauvegarde invalide.');
    }
  });
  const restoredSettings = await restoreSettings(settingsPath, settings);
  for (const plan of plans) await restorePlan(plansDir, plan);
  const restoredHistory = await replaceHistory(historyPath, history);
  const restoredCache = await replaceAnalysisCache(cachePath, cache);
  return {
    plans: plans.length,
    history: restoredHistory.length,
    cache: restoredCache.length,
    settings: restoredSettings.restored,
  };
}
