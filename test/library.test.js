import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createZip, readZip } from '../lib/zip.js';
import { createShortsZip } from '../lib/shorts.js';
import { makeTestServer } from '../test-support/helpers.js';

test('le ZIP est structuré avec les noms et contenus des fichiers', () => {
  const zip = createZip([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'b.txt', data: Buffer.from('world') },
  ]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.ok(zip.includes(Buffer.from('a.txt')));
  assert.ok(zip.includes(Buffer.from('b.txt')));
  assert.ok(zip.includes(Buffer.from('hello')));
  assert.ok(zip.includes(Buffer.from('world')));
});

test('la lecture ZIP vérifie les contenus et rejette une archive corrompue', () => {
  const zip = createZip([{ name: 'a.txt', data: Buffer.from('hello') }]);
  assert.equal(readZip(zip)[0].data.toString('utf8'), 'hello');
  const corrupted = Buffer.from(zip);
  corrupted[35] = 'j'.charCodeAt(0);
  assert.throws(() => readZip(corrupted), /Contrôle ZIP invalide/);
});

test('la bibliothèque produit et sert un ZIP de tous les Shorts', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-library-'));
  const shortsDir = path.join(tempDir, 'shorts');
  await fs.mkdir(shortsDir, { recursive: true });
  await fs.writeFile(path.join(shortsDir, 'short-1.mp4'), 'first');
  await fs.writeFile(path.join(shortsDir, 'short-2.mp4'), 'second');
  await fs.writeFile(path.join(shortsDir, 'notes.txt'), 'ignored');
  const { api, base, close } = await makeTestServer({ shortsDir, settingsPath: path.join(tempDir, 'settings.json') });
  try {
    const archive = await createShortsZip(shortsDir);
    assert.equal(archive.filename, 'clipfinder-shorts.zip');
    assert.equal(archive.data.readUInt32LE(0), 0x04034b50);
    assert.ok(archive.data.includes(Buffer.from('short-1.mp4')));
    assert.ok(archive.data.includes(Buffer.from('short-2.mp4')));
    assert.equal(archive.data.includes(Buffer.from('notes.txt')), false);

    const noToken = await fetch(`${base}/api/shorts/download`, { method: 'POST' });
    assert.equal(noToken.status, 403);
    const response = await api('/api/shorts/download', { method: 'POST' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/zip/);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.readUInt32LE(0), 0x04034b50);
    assert.ok(body.includes(Buffer.from('short-1.mp4')));
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
