import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeCrop, exportClips, resolveExportOptions } from '../lib/export.js';
import { makeTestServer } from '../test-support/helpers.js';

test('les formats 9:16, 1:1 et 16:9 ont des dimensions et des ratios corrects', () => {
  assert.deepEqual([resolveExportOptions('720', '9:16').width, resolveExportOptions('720', '9:16').height], [720, 1280]);
  assert.deepEqual([resolveExportOptions('720', '1:1').width, resolveExportOptions('720', '1:1').height], [720, 720]);
  assert.deepEqual([resolveExportOptions('1080', '16:9').width, resolveExportOptions('1080', '16:9').height], [1920, 1080]);
  assert.equal(resolveExportOptions('720', '1:1').ratio, 1);
  assert.throws(() => resolveExportOptions('720', '__proto__'), (error) => error.statusCode === 400);
  assert.throws(() => resolveExportOptions('720', '4:3'), (error) => error.statusCode === 400);
  const square = computeCrop(1920, 1080, 1);
  assert.equal(square.cropW, 1080);
  assert.equal(square.cropH, 1080);
});

test('les options d’export refusent une qualité ou un format invalide', () => {
  assert.throws(() => resolveExportOptions('360', '9:16'), (error) => error.statusCode === 400);
  assert.throws(() => resolveExportOptions('720', '4:3'), (error) => error.statusCode === 400);
});

test('l’export normal ne génère aucun fichier de sous-titres', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-normal-'));
  const outDir = path.join(tempDir, 'shorts');
  let filter = '';
  try {
    const outputs = await exportClips({
      plan: { clips: [{ start: 0, end: 10, text: 'Bonjour le monde' }] },
      video: '/tmp/source.mp4',
      outDir,
      exportId: 'b'.repeat(16),
      format: '1:1',
      probe: async () => ({ duration: 60, width: 1920, height: 1080 }),
      exec: async (command, args) => {
        assert.equal(command, 'ffmpeg');
        filter = args[args.indexOf('-vf') + 1];
        await fs.writeFile(args[args.length - 1], 'encoded');
      },
    });
    assert.equal(outputs.length, 1);
    assert.match(filter, /scale=720:720/);
    assert.doesNotMatch(filter, /subtitles=|FontName=/);
    assert.deepEqual(await fs.readdir(outDir), [`short-${'b'.repeat(16)}-1.mp4`]);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('l’API refuse les formats et qualités invalides', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-validation-'));
  const { api, close } = await makeTestServer({ settingsPath: path.join(tempDir, 'settings.json') });
  try {
    const invalidFormat = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: 'fake', approve: true, format: '4:3', requestId: 'invalid-format' }),
    });
    assert.equal(invalidFormat.status, 400);
    const invalidQuality = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId: 'fake', approve: true, quality: '360', requestId: 'invalid-quality' }),
    });
    assert.equal(invalidQuality.status, 400);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
