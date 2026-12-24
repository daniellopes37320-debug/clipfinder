import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

test('plusieurs vidéos peuvent être importées séquentiellement avec le même requestId', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-multiple-upload-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const { api, close } = await makeTestServer({ uploadDir, settingsPath: path.join(tempDir, 'settings.json') });
  try {
    const first = await api('/api/upload?name=first.mp4&requestId=batch-test', { method: 'POST', body: Buffer.from('first') });
    const second = await api('/api/upload?name=second.mp4&requestId=batch-test', { method: 'POST', body: Buffer.from('second') });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const listed = await (await api('/api/uploads')).json();
    assert.equal(listed.videos.length, 2);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
