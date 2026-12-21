import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { httpError } from '../lib/errors.js';

test('annulation d’un export en cours', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-cancel-'));
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const { api, close } = await makeTestServer({
    uploadDir: path.join(tempDir, 'uploads'),
    shortsDir: path.join(tempDir, 'shorts'),
    analyze: async () => ({
      plan: { clips: [{ start: 0, end: 10 }] },
      mode: 'local',
      clips: [{ start: 0, end: 10, title: 'Clip' }],
      notice: '',
    }),
    exportVideo: ({ signal }) => {
      notifyStarted();
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(httpError(409, 'Export annulé.')), { once: true });
      });
    },
  });
  try {
    const upload = await api('/api/upload?name=source.mp4', { method: 'POST', body: Buffer.from('video') });
    const uploaded = await upload.json();
    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', uploadId: uploaded.uploadId }),
    });
    const { planId } = await analyzed.json();
    const exportPromise = api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, requestId: 'request-1' }),
    });
    await started;
    const cancelled = await api('/api/export?requestId=request-1', { method: 'DELETE' });
    assert.equal(cancelled.status, 200);
    const exported = await exportPromise;
    assert.equal(exported.status, 409);

    const pendingCancel = await api('/api/export?requestId=pending-1', { method: 'DELETE' });
    assert.equal(pendingCancel.status, 200);
    assert.equal((await pendingCancel.json()).pending, true);
    const lateExport = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, requestId: 'pending-1' }),
    });
    assert.equal(lateExport.status, 409);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('annulation d’un upload côté serveur, même avant son démarrage', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-upload-cancel-api-'));
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const { api, close } = await makeTestServer({
    uploadDir: path.join(tempDir, 'uploads'),
    shortsDir: path.join(tempDir, 'shorts'),
    validateVideo: async () => {
      notifyStarted();
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { duration: 10, width: 16, height: 16 };
    },
  });
  try {
    const uploadPromise = api('/api/upload?name=source.mp4&requestId=upload-1', {
      method: 'POST',
      body: Buffer.from('video'),
    });
    await started;
    const cancelled = await api('/api/upload?requestId=upload-1', { method: 'DELETE' });
    assert.equal(cancelled.status, 200);
    const response = await uploadPromise;
    assert.equal(response.status, 409);
    assert.deepEqual((await (await api('/api/uploads')).json()).videos, []);

    const pending = await api('/api/upload?requestId=pending-upload', { method: 'DELETE' });
    assert.equal(pending.status, 200);
    assert.equal((await pending.json()).pending, true);
    const late = await api('/api/upload?name=late.mp4&requestId=pending-upload', {
      method: 'POST',
      body: Buffer.from('video'),
    });
    assert.equal(late.status, 409);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
