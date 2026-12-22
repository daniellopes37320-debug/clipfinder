import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getWhisperSettings, loadSettings, setWhisperSettings } from '../lib/settings.js';
import { makeTestServer } from '../test-support/helpers.js';

const ENV_KEYS = [
  'WHISPER_COMMAND', 'WHISPER_MODEL', 'WHISPER_LANGUAGE', 'WHISPER_TIMEOUT_MS',
  'AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY',
];

test('les réglages Whisper sont persistés, rechargés et modifiables via l’API', async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-whisper-settings-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  let server;
  try {
    await setWhisperSettings(settingsPath, { command: '/opt/whisper', model: 'small', language: 'fr', timeoutMs: 120000 });
    assert.deepEqual(getWhisperSettings(), { command: '/opt/whisper', model: 'small', language: 'fr', timeoutMs: 120000 });
    for (const key of ENV_KEYS.slice(0, 4)) delete process.env[key];
    await loadSettings(settingsPath);
    assert.equal(process.env.WHISPER_MODEL, 'small');
    server = await makeTestServer({ settingsPath });
    const initial = await (await server.api('/api/settings')).json();
    assert.equal(initial.whisper.command, '/opt/whisper');
    const updated = await server.api('/api/settings/whisper', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'medium' }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).whisper.model, 'medium');
    assert.equal(getWhisperSettings().command, '/opt/whisper');
    const invalid = await server.api('/api/settings/whisper', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ timeoutMs: 10 }),
    });
    assert.equal(invalid.status, 400);
  } finally {
    if (server) await server.close();
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
