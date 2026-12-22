import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

test('la progression indique les clips terminés puis l’export completed', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-progress-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const plansDir = path.join(tempDir, 'plans');
  const shortsDir = path.join(tempDir, 'shorts');
  const clips = [{ start: 0, end: 10, text: 'Un' }, { start: 20, end: 30, text: 'Deux' }];
  let notifyProgress;
  const progressed = new Promise((resolve) => { notifyProgress = resolve; });
  let releaseExport;
  let receivedOptions = null;
  const releasePromise = new Promise((resolve) => { releaseExport = resolve; });
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir,
    shortsDir,
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async () => ({ plan: { duration: 120, clips }, mode: 'local', clips, notice: '' }),
    exportVideo: async ({ onProgress, ...options }) => {
      receivedOptions = options;
      onProgress({ completed: 1, total: 2, current: 1, name: 'short-1.mp4' });
      notifyProgress();
      await releasePromise;
      return [path.join(shortsDir, 'short-1.mp4'), path.join(shortsDir, 'short-2.mp4')];
    },
  });
  let exportPromise;
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    });
    const { planId } = await analyzed.json();
    exportPromise = api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, format: '16:9', burnSubtitles: true, fontName: 'Arial', fontSize: 30, requestId: 'progress-test' }),
    });
    await progressed;
    const running = await (await api('/api/export/status?requestId=progress-test')).json();
    assert.equal(running.progress.status, 'running');
    assert.equal(running.progress.completed, 1);
    assert.equal(running.progress.total, 2);
    releaseExport();
    const response = await exportPromise;
    assert.equal(response.status, 200);
    assert.equal(receivedOptions.format, '16:9');
    assert.equal(receivedOptions.burnSubtitles, true);
    assert.equal(receivedOptions.fontSize, 30);
    const completed = await (await api('/api/export/status?requestId=progress-test')).json();
    assert.equal(completed.progress.status, 'completed');
    assert.equal(completed.progress.completed, 2);
  } finally {
    releaseExport();
    if (exportPromise) await exportPromise.catch(() => {});
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
