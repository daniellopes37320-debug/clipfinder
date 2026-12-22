import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

test('l’API exporte uniquement les clips sélectionnés', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-selection-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  await fs.mkdir(shortsDir, { recursive: true });
  await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'short');
  const clips = [
    { start: 0, end: 10, title: 'Premier', text: 'Premier' },
    { start: 20, end: 30, title: 'Second', text: 'Second' },
  ];
  let receivedUrl;
  let exportedPlan = null;
  const { api, close } = await makeTestServer({
    uploadDir,
    shortsDir,
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async ({ url }) => {
      receivedUrl = url;
      return { plan: { clips }, mode: 'local', clips, notice: '' };
    },
    exportVideo: async ({ plan }) => {
      exportedPlan = plan;
      return [path.join(shortsDir, 'short-1.mp4')];
    },
  });
  try {
    const upload = await api('/api/upload?name=source.mp4', { method: 'POST', body: Buffer.from('fake video') });
    assert.equal(upload.status, 201);
    const { uploadId } = await upload.json();
    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, url: '', duration: 40, count: 2 }),
    });
    assert.equal(analyzed.status, 200);
    assert.equal(receivedUrl, '');
    const { planId } = await analyzed.json();

    const response = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, quality: '720', clipIndexes: [1], requestId: 'select-test' }),
    });
    assert.equal(response.status, 200);
    assert.equal(exportedPlan.clips.length, 1);
    assert.equal(exportedPlan.clips[0].start, 20);

    exportedPlan = null;
    const invalid = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, clipIndexes: [0, 0], requestId: 'invalid-select' }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(exportedPlan, null);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
