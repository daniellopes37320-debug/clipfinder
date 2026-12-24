import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

test('le cache évite les analyses répétées et le mode offline refuse les miss', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-offline-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const plansDir = path.join(tempDir, 'plans');
  const cachePath = path.join(tempDir, 'cache.json');
  const clips = [{ start: 0, end: 10, title: 'Clip', text: 'Texte' }];
  let calls = 0;
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir,
    cachePath,
    historyPath: path.join(tempDir, 'history.json'),
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async () => {
      calls += 1;
      return { plan: { duration: 120, mode: 'gemini', clips }, mode: 'gemini', clips, notice: '', retryable: false };
    },
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const analyze = (body) => api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, url: '', duration: 40, count: 3, ...body }),
    });
    const first = await (await analyze({})).json();
    assert.equal(first.cached, false);
    const second = await (await analyze({})).json();
    assert.equal(second.cached, true);
    const offline = await (await analyze({ offline: true })).json();
    assert.equal(offline.cached, true);
    assert.equal(calls, 1);
    const miss = await analyze({ offline: true, duration: 50 });
    assert.equal(miss.status, 404);
    assert.equal(calls, 1);
    assert.equal((await fs.readFile(cachePath, 'utf8')).includes(tempDir), false);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
