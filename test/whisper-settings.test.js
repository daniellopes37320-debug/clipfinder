import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

test('les anciens réglages de transcription locale sont retirés de l’API', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-settings-clean-'));
  const { api, close } = await makeTestServer({ settingsPath: path.join(tempDir, 'settings.json') });
  try {
    const settings = await (await api('/api/settings')).json();
    assert.equal(settings.whisper, undefined);
    const response = await api('/api/settings/whisper', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'small' }),
    });
    assert.equal(response.status, 404);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
