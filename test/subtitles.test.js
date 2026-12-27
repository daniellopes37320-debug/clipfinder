import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPlan } from '../lib/plans.js';
import { makeTestServer } from '../test-support/helpers.js';

test('l’ancienne route d’export de sous-titres est retirée', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-no-subtitles-'));
  const { api, close } = await makeTestServer({ settingsPath: path.join(tempDir, 'settings.json') });
  try {
    const response = await api('/api/subtitles/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 404);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('le CLI ne propose plus de commande de sous-titres', async () => {
  const source = await fs.readFile(new URL('../clipfinder.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /command === 'subtitles'|burn-subtitles|createSubtitleFiles/);
});

test('le module d’export ne génère plus de fichiers SRT', async () => {
  const source = await fs.readFile(new URL('../lib/export.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /formatSubtitles|subtitlesForClip|resolveBurnOptions|\.srt/);
});

test('les plans ne conservent plus le format de sous-titres', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-plan-clean-'));
  try {
    const record = await createPlan(tempDir, {
      uploadId: 'upload-test',
      plan: { duration: 30, mode: 'local', subtitleFormat: 'srt', clips: [{ start: 0, end: 10, title: 'Clip' }] },
    });
    assert.equal(record.subtitleFormat, undefined);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
