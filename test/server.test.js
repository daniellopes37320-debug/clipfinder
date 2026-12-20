import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';

test('serveur local : page, upload, analyse, lecteur et validation avant export', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-test-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  let exportCalled = false;
  let receivedQuality = null;
  const server = createServer({
    analyze: async () => ({
      plan: { video: '/tmp/source.mp4', clips: [] },
      mode: 'local',
      clips: [],
      notice: '',
    }),
    exportVideo: async ({ quality }) => {
      exportCalled = true;
      receivedQuality = quality;
      return ['short-1.mp4'];
    },
    uploadDir,
    shortsDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /ClipFinder/);
    assert.match(html, /type="file"/);
    assert.match(html, /Google Takeout/);
    assert.match(html, /Mes Shorts générés/);
    const upload = await fetch(`${base}/api/upload?name=${encodeURIComponent('ma video.mp4')}`, {
      method: 'POST',
      body: Buffer.from('fake video'),
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    assert.equal(uploaded.name, 'ma video.mp4');
    assert.equal(await fs.readFile(uploaded.path, 'utf8'), 'fake video');
    const analyzed = await fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', video: uploaded.path }),
    });
    assert.equal(analyzed.status, 200);
    assert.equal((await analyzed.json()).mode, 'local');
    await fs.mkdir(shortsDir, { recursive: true });
    await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'fake short');
    const shorts = await fetch(`${base}/api/shorts`);
    assert.equal(shorts.status, 200);
    const shortsData = await shorts.json();
    assert.equal(shortsData.shorts.length, 1);
    assert.equal(shortsData.shorts[0].url, '/media/shorts/short-1.mp4');
    const media = await fetch(`${base}/media/shorts/short-1.mp4`, { headers: { range: 'bytes=0-4' } });
    assert.equal(media.status, 206);
    assert.equal(await media.text(), 'fake ');
    const rejected = await fetch(`${base}/api/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: false }),
    });
    assert.equal(rejected.status, 400);
    assert.equal(exportCalled, false);
    const approved = await fetch(`${base}/api/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: { clips: [] }, video: uploaded.path, approve: true, quality: '720' }),
    });
    assert.equal(approved.status, 200);
    assert.equal(exportCalled, true);
    assert.equal(receivedQuality, '720');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
