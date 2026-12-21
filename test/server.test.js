import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { resolveUpload } from '../lib/upload.js';

test('serveur local : sécurité, upload, analyse, lecture et export par identifiants', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-test-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  let exportCalled = false;
  let receivedQuality = null;
  let exportedPlan = null;
  const { api, base, close } = await makeTestServer({
    uploadDir,
    shortsDir,
    analyze: async ({ uploadId }) => ({
      plan: { uploadId, video: '/chemin/interdit.mp4', clips: [{ start: 0, end: 10 }] },
      mode: 'local',
      clips: [{ start: 0, end: 10, title: 'Clip', text: 'Texte du clip' }],
      notice: '',
    }),
    exportVideo: async ({ quality, plan }) => {
      exportCalled = true;
      receivedQuality = quality;
      exportedPlan = plan;
      return [path.join(shortsDir, 'short-1.mp4')];
    },
  });
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /ClipFinder/);
    assert.match(html, /type="file"/);
    assert.doesNotMatch(html, /Exporter mes propres vidéos YouTube/);
    assert.match(html, /Mes Shorts générés/);
    assert.match(html, /Réglages IA/);

    const upload = await api(`/api/upload?name=${encodeURIComponent('ma video.mp4')}`, {
      method: 'POST',
      body: Buffer.from('fake video'),
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    assert.equal(uploaded.name, 'ma video.mp4');
    assert.equal('path' in uploaded, false);
    const stored = await resolveUpload(uploadDir, uploaded.uploadId);
    assert.equal(await fs.readFile(stored.path, 'utf8'), 'fake video');

    const rejectedPath = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', video: stored.path }),
    });
    assert.equal(rejectedPath.status, 400);

    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', uploadId: uploaded.uploadId }),
    });
    assert.equal(analyzed.status, 200);
    const analysis = await analyzed.json();
    assert.ok(analysis.planId);
    assert.equal('plan' in analysis, false);
    assert.equal(JSON.stringify(analysis).includes(tempDir), false);

    await fs.mkdir(shortsDir, { recursive: true });
    await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'fake short');
    const shorts = await api('/api/shorts');
    assert.equal(shorts.status, 200);
    const shortsData = await shorts.json();
    assert.equal(shortsData.shorts.length, 1);
    const media = await api('/media/shorts/short-1.mp4', { headers: { range: 'bytes=0-4' } });
    assert.equal(media.status, 206);
    assert.equal(await media.text(), 'fake ');
    const head = await api('/media/shorts/short-1.mp4', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '10');

    const rejected = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: analysis.planId, approve: false }),
    });
    assert.equal(rejected.status, 400);
    assert.equal(exportCalled, false);
    const approved = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: analysis.planId, approve: true, quality: '720', requestId: 'request-test' }),
    });
    assert.equal(approved.status, 200);
    const exported = await approved.json();
    assert.equal(exportCalled, true);
    assert.equal(receivedQuality, '720');
    assert.equal(exportedPlan.video, undefined);
    assert.equal(exported.outputs[0].url, '/media/shorts/short-1.mp4');
    assert.equal(JSON.stringify(exported).includes(tempDir), false);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
