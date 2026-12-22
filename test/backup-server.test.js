import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { createPlan } from '../lib/plans.js';
import { readZip } from '../lib/zip.js';

test('les routes Sauvegarde et historique fonctionnent avec les exports', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-backup-server-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const plansDir = path.join(tempDir, 'plans');
  const shortsDir = path.join(tempDir, 'shorts');
  const historyPath = path.join(tempDir, 'history.json');
  const cachePath = path.join(tempDir, 'cache.json');
  const settingsPath = path.join(tempDir, 'settings.json');
  await fs.writeFile(settingsPath, JSON.stringify({ WHISPER_MODEL: 'small', MISTRAL_API_KEY: 'test-only-secret' }));
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir,
    shortsDir,
    historyPath,
    cachePath,
    settingsPath,
    exportVideo: async () => {
      await fs.mkdir(shortsDir, { recursive: true });
      const output = path.join(shortsDir, 'short-1.mp4');
      await fs.writeFile(output, 'fake short');
      return [output];
    },
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const plan = await createPlan(plansDir, {
      uploadId,
      name: 'video.mp4',
      plan: { duration: 30, clips: [{ start: 0, end: 10, title: 'Clip', text: 'Texte' }] },
    });
    const exported = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: plan.id, approve: true, requestId: 'history-test' }),
    });
    assert.equal(exported.status, 200);
    const historyResponse = await api('/api/history');
    const history = await historyResponse.json();
    assert.equal(historyResponse.status, 200);
    assert.equal(history.summary.exports, 1);
    assert.equal(history.summary.completed, 1);
    assert.equal(history.summary.clips, 1);
    assert.equal(history.history[0].status, 'completed');

    const backupResponse = await api('/api/backup', { method: 'POST' });
    assert.equal(backupResponse.status, 200);
    assert.match(backupResponse.headers.get('content-type'), /application\/zip/);
    const archive = Buffer.from(await backupResponse.arrayBuffer());
    const entries = readZip(archive);
    const settings = JSON.parse(entries.find((entry) => entry.name === 'settings.json').data.toString('utf8'));
    assert.equal(settings.MISTRAL_API_KEY, undefined);
    assert.equal(settings.WHISPER_MODEL, 'small');
    assert.ok(entries.some((entry) => entry.name === 'history.json'));

    const restored = await api('/api/backup/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: archive,
    });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).plans, 1);
    const invalid = await api('/api/backup/restore', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'not a zip',
    });
    assert.equal(invalid.status, 415);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
