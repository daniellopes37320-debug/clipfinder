import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createBackup, restoreBackup } from '../lib/backup.js';
import { readZip } from '../lib/zip.js';
import { createPlan, getPlan, listPlans } from '../lib/plans.js';
import { appendHistory, listHistory } from '../lib/history.js';
import { cacheAnalysis, getCachedAnalysis } from '../lib/analysis-cache.js';
import { sanitizeSettingsForBackup } from '../lib/settings.js';

test('la sauvegarde ne conserve que des réglages scalaires sûrs', () => {
  const settings = JSON.parse('{"WHISPER_MODEL":"small","SAFE_FLAG":true,"NESTED":{"MISTRAL_API_KEY":"hidden"},"__proto__":{"polluted":true},"CONSTRUCTOR":"bad"}');
  assert.deepEqual(sanitizeSettingsForBackup(settings), { WHISPER_MODEL: 'small', SAFE_FLAG: true });
  assert.equal({}.polluted, undefined);
});

test('la sauvegarde exclut les secrets et restaure les données locales', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-backup-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const plansDir = path.join(tempDir, 'plans');
  const historyPath = path.join(tempDir, 'history.json');
  const cachePath = path.join(tempDir, 'cache.json');
  const clips = [{ start: 0, end: 10, title: 'Clip', text: 'Texte', metadata: { title: 'Titre', description: 'Description', hashtags: ['#Test'] } }];
  const cacheKey = 'a'.repeat(64);
  try {
    await fs.writeFile(settingsPath, JSON.stringify({ AI_PROVIDER: 'mistral', WHISPER_MODEL: 'small', MISTRAL_API_KEY: 'secret', MISTRAL_API_KEY_ENCRYPTED: 'encrypted-secret' }));
    await createPlan(plansDir, { plan: { duration: 30, clips }, uploadId: 'a'.repeat(16), name: 'video.mp4' });
    await appendHistory(historyPath, { planId: 'plan', planName: 'Video', clipCount: 1, quality: '720', status: 'completed', durationSeconds: 10, sizeBytes: 123, outputs: ['short-1.mp4'] });
    await cacheAnalysis(cachePath, cacheKey, { plan: { duration: 30, clips }, mode: 'local', clips, notice: '', retryable: false });
    const backup = await createBackup({ settingsPath, plansDir, historyPath, cachePath });
    const entries = readZip(backup.data);
    const settings = JSON.parse(entries.find((entry) => entry.name === 'settings.json').data.toString('utf8'));
    assert.equal(settings.MISTRAL_API_KEY, undefined);
    assert.equal(settings.MISTRAL_API_KEY_ENCRYPTED, undefined);
    assert.equal(settings.WHISPER_MODEL, 'small');
    assert.equal(JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data.toString('utf8')).secretsExcluded, true);

    const restoreDir = path.join(tempDir, 'restore');
    const restoredSettingsPath = path.join(restoreDir, 'settings.json');
    await fs.mkdir(restoreDir, { recursive: true });
    await fs.writeFile(restoredSettingsPath, JSON.stringify({ MISTRAL_API_KEY: 'keep-secret' }));
    const result = await restoreBackup({
      data: backup.data,
      settingsPath: restoredSettingsPath,
      plansDir: path.join(restoreDir, 'plans'),
      historyPath: path.join(restoreDir, 'history.json'),
      cachePath: path.join(restoreDir, 'cache.json'),
    });
    assert.equal(result.plans, 1);
    assert.equal(result.history, 1);
    assert.equal(result.cache, 1);
    const restoredPlans = await listPlans(path.join(restoreDir, 'plans'));
    assert.equal(restoredPlans.length, 1);
    assert.equal(restoredPlans[0].name, 'video.mp4');
    assert.deepEqual(restoredPlans[0].clips[0].metadata, { title: 'Titre', description: 'Description', hashtags: ['#Test'] });
    assert.equal((await getPlan(path.join(restoreDir, 'plans'), restoredPlans[0].id)).name, 'video.mp4');
    assert.equal((await listHistory(path.join(restoreDir, 'history.json'))).length, 1);
    assert.equal((await getCachedAnalysis(path.join(restoreDir, 'cache.json'), cacheKey)).plan.duration, 30);
    const restoredSettings = JSON.parse(await fs.readFile(restoredSettingsPath, 'utf8'));
    assert.equal(restoredSettings.MISTRAL_API_KEY, 'keep-secret');
    assert.equal(restoredSettings.WHISPER_MODEL, 'small');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
