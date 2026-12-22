import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { createVideoThumbnail } from '../lib/thumbnails.js';

test('FFmpeg produit une image JPEG mise en cache', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-thumbnail-'));
  const filePath = path.join(tempDir, 'video.mp4');
  await fs.writeFile(filePath, 'fake video');
  let calls = 0;
  const cache = new Map();
  const exec = async (command, args) => {
    calls += 1;
    assert.equal(command, 'ffmpeg');
    assert.ok(args.includes('12.5'));
    return { stdout: Buffer.from([0xff, 0xd8, 0xff]) };
  };
  try {
    const first = await createVideoThumbnail(filePath, { start: 12.5, cache, exec });
    const second = await createVideoThumbnail(filePath, { start: 12.5, cache, exec });
    assert.equal(first.contentType, 'image/jpeg');
    assert.deepEqual(first.data, Buffer.from([0xff, 0xd8, 0xff]));
    assert.equal(calls, 1);
    assert.equal(second, first);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('les routes de miniatures résolvent uniquement les médias importés', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-thumbnail-routes-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  const { api, close } = await makeTestServer({
    uploadDir,
    shortsDir,
    createThumbnail: async (filePath, { start }) => ({ data: Buffer.from(`image:${start}`), contentType: 'image/jpeg' }),
  });
  try {
    const upload = await api('/api/upload?name=source.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const image = await api(`/api/thumbnails/upload/${uploadId}?start=12.5`);
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /image\/jpeg/);
    assert.equal(await image.text(), 'image:12.5');
    await fs.mkdir(shortsDir, { recursive: true });
    await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'fake short');
    const shortImage = await api('/api/thumbnails/short/short-1.mp4');
    assert.equal(shortImage.status, 200);
    assert.equal(await shortImage.text(), 'image:0');
    const invalid = await api(`/api/thumbnails/upload/${uploadId}?start=-1`);
    assert.equal(invalid.status, 400);
    const invalidId = await api('/api/thumbnails/upload/not-valid');
    assert.equal(invalidId.status, 400);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
