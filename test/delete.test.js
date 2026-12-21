import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { resolveUpload } from '../lib/upload.js';

test('supprime les imports et les Shorts sans toucher aux fichiers externes', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-delete-test-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  const { api, close } = await makeTestServer({ uploadDir, shortsDir });
  try {
    const upload = await api(`/api/upload?name=${encodeURIComponent('ma video.mp4')}`, {
      method: 'POST',
      body: Buffer.from('fake video'),
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    const stored = await resolveUpload(uploadDir, uploaded.uploadId);

    const uploadsResponse = await api('/api/uploads');
    assert.equal(uploadsResponse.status, 200);
    const uploadsData = await uploadsResponse.json();
    const listedUpload = uploadsData.videos.find((video) => video.id === uploaded.uploadId);
    assert.equal(listedUpload.name, 'ma video.mp4');
    assert.equal(listedUpload.url, `/media/uploads/${uploaded.uploadId}`);

    await fs.mkdir(shortsDir, { recursive: true });
    const shortPath = path.join(shortsDir, 'short-1.mp4');
    await fs.writeFile(shortPath, 'fake short');
    const outsidePath = path.join(tempDir, 'outside.mp4');
    await fs.writeFile(outsidePath, 'keep me');

    const invalidShort = await api('/api/shorts/..%2Foutside.mp4', { method: 'DELETE' });
    assert.equal(invalidShort.status, 400);
    const invalidUpload = await api('/api/uploads/not-valid', { method: 'DELETE' });
    assert.equal(invalidUpload.status, 400);
    assert.equal(await fs.readFile(outsidePath, 'utf8'), 'keep me');

    const deletedShort = await api('/api/shorts/short-1.mp4', { method: 'DELETE' });
    assert.equal(deletedShort.status, 200);
    await assert.rejects(fs.stat(shortPath));

    const deletedUpload = await api(`/api/uploads/${uploaded.uploadId}`, { method: 'DELETE' });
    assert.equal(deletedUpload.status, 200);
    await assert.rejects(fs.stat(stored.path));
    await assert.rejects(fs.stat(`${stored.path}.json`));

    const remainingUploads = await (await api('/api/uploads')).json();
    assert.equal(remainingUploads.videos.some((video) => video.id === uploaded.uploadId), false);
    assert.equal(await fs.readFile(outsidePath, 'utf8'), 'keep me');
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
