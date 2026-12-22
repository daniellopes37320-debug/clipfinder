import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { makeTestServer } from '../test-support/helpers.js';
import { httpError } from '../lib/errors.js';
import { saveUpload } from '../lib/upload.js';

function rawRequest(base, requestPath, headers = {}) {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: url.hostname,
      port: url.port,
      path: requestPath,
      method: 'GET',
      headers,
    }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject);
    request.end();
  });
}

test('protection CSRF, Origin et Host', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-security-'));
  const { api, base, close } = await makeTestServer({
    uploadDir: path.join(tempDir, 'uploads'),
    shortsDir: path.join(tempDir, 'shorts'),
    settingsPath: path.join(tempDir, 'settings.json'),
  });
  try {
    const noToken = await fetch(`${base}/api/settings/mistral`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'fake' }),
    });
    assert.equal(noToken.status, 403);
    const wrongOrigin = await api('/api/settings', { headers: { origin: 'http://evil.example' } });
    assert.equal(wrongOrigin.status, 403);
    assert.equal(await rawRequest(base, '/api/settings', { host: 'evil.example' }), 403);
    assert.equal((await api('/api/settings')).status, 200);
    const arbitraryPath = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: 'fake', video: '/etc/passwd', approve: true }),
    });
    assert.equal(arbitraryPath.status, 400);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('limites d’upload et rejet des contenus invalides', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-upload-limits-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const { api, close } = await makeTestServer({
    uploadDir,
    shortsDir: path.join(tempDir, 'shorts'),
    maxUploadBytes: 5,
    maxUploads: 1,
    maxTotalBytes: 10,
  });
  try {
    const first = await api('/api/upload?name=first.mp4', { method: 'POST', body: Buffer.from('12345') });
    assert.equal(first.status, 201);
    const tooMany = await api('/api/upload?name=second.mp4', { method: 'POST', body: Buffer.from('1') });
    assert.equal(tooMany.status, 413);
    const uploaded = await first.json();
    assert.equal((await api(`/api/uploads/${uploaded.uploadId}`, { method: 'DELETE' })).status, 200);
    const tooLarge = await api('/api/upload?name=large.mp4', { method: 'POST', body: Buffer.from('123456') });
    assert.equal(tooLarge.status, 413);
    const wrongExtension = await api('/api/upload?name=notes.txt', { method: 'POST', body: Buffer.from('1') });
    assert.equal(wrongExtension.status, 415);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  const invalidDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-invalid-upload-'));
  const invalidServer = await makeTestServer({
    uploadDir: path.join(invalidDir, 'uploads'),
    shortsDir: path.join(invalidDir, 'shorts'),
    validateVideo: async () => { throw httpError(422, 'Vidéo invalide.'); },
  });
  try {
    const response = await invalidServer.api('/api/upload?name=invalid.mp4', { method: 'POST', body: Buffer.from('not video') });
    assert.equal(response.status, 422);
    assert.deepEqual((await (await invalidServer.api('/api/uploads')).json()).videos, []);
  } finally {
    await invalidServer.close();
    await fs.rm(invalidDir, { recursive: true, force: true });
  }
});

test('deux uploads concurrents ne franchissent pas les limites', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-upload-race-'));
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
    const firstPromise = api('/api/upload?name=first.mp4', { method: 'POST', body: Buffer.from('first') });
    await started;
    const second = await api('/api/upload?name=second.mp4', { method: 'POST', body: Buffer.from('second') });
    assert.equal(second.status, 409);
    const first = await firstPromise;
    assert.equal(first.status, 201);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('annulation pendant la validation nettoie le fichier temporaire', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-upload-cancel-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const controller = new AbortController();
  const request = Readable.from([Buffer.from('fake video')]);
  request.headers = {};
  try {
    await assert.rejects(saveUpload(request, {
      url: new URL('http://127.0.0.1/api/upload?name=test.mp4'),
      uploadDir,
      signal: controller.signal,
      validateVideo: async () => {
        controller.abort();
        return { duration: 10, width: 16, height: 16 };
      },
    }), (error) => error.statusCode === 409);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('lecteur média : HEAD, ranges valides et ranges invalides', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-media-'));
  const shortsDir = path.join(tempDir, 'shorts');
  await fs.mkdir(shortsDir, { recursive: true });
  await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'fake short');
  const { api, close } = await makeTestServer({ shortsDir });
  try {
    const suffix = await api('/media/shorts/short-1.mp4', { headers: { range: 'bytes=-4' } });
    assert.equal(suffix.status, 206);
    assert.equal(await suffix.text(), 'hort');
    const invalid = await api('/media/shorts/short-1.mp4', { headers: { range: 'bytes=999-' } });
    assert.equal(invalid.status, 416);
    const head = await api('/media/shorts/short-1.mp4', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '10');
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('les uploads chunked respectent le budget total pendant le flux', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-chunked-capacity-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const options = {
    uploadDir,
    maxBytes: 100,
    maxUploads: 2,
    maxTotalBytes: 10,
    validateVideo: async () => ({ duration: 10, width: 16, height: 16 }),
  };
  try {
    const first = Readable.from([Buffer.from('12345')]);
    first.headers = {};
    await saveUpload(first, { ...options, url: new URL('http://127.0.0.1/api/upload?name=first.mp4') });
    const second = Readable.from([Buffer.from('123456')]);
    second.headers = {};
    await assert.rejects(saveUpload(second, { ...options, url: new URL('http://127.0.0.1/api/upload?name=second.mp4') }), (error) => error.statusCode === 413);
    const temporaryFiles = (await fs.readdir(uploadDir)).filter((name) => name.endsWith('.upload.tmp'));
    assert.deepEqual(temporaryFiles, []);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
