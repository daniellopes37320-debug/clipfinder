import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { loadSettings, updateMistralApiKey } from '../lib/settings.js';

const encrypt = async (value) => `encrypted:${value}`;
const decrypt = async (value) => value.replace(/^encrypted:/, '');

test('la clé Mistral est chiffrée, persistée puis rechargée', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-settings-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const previousKey = process.env.MISTRAL_API_KEY;
  try {
    delete process.env.MISTRAL_API_KEY;
    await updateMistralApiKey(settingsPath, 'fake-local-key', { encrypt, platform: 'win32' });
    assert.equal(process.env.MISTRAL_API_KEY, 'fake-local-key');
    const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
    assert.equal(saved.MISTRAL_API_KEY, undefined);
    assert.equal(saved.MISTRAL_API_KEY_ENCRYPTED, 'encrypted:fake-local-key');

    delete process.env.MISTRAL_API_KEY;
    await loadSettings(settingsPath, { decrypt, encrypt, platform: 'win32' });
    assert.equal(process.env.MISTRAL_API_KEY, 'fake-local-key');

    await updateMistralApiKey(settingsPath, '', { encrypt, platform: 'win32' });
    assert.equal(process.env.MISTRAL_API_KEY, undefined);
    assert.equal(JSON.parse(await fs.readFile(settingsPath, 'utf8')).MISTRAL_API_KEY_ENCRYPTED, undefined);

    await fs.writeFile(settingsPath, JSON.stringify({ MISTRAL_API_KEY: 'legacy-key' }));
    delete process.env.MISTRAL_API_KEY;
    await loadSettings(settingsPath, { decrypt, encrypt, platform: 'win32' });
    const migrated = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
    assert.equal(process.env.MISTRAL_API_KEY, 'legacy-key');
    assert.equal(migrated.MISTRAL_API_KEY, undefined);
    assert.equal(migrated.MISTRAL_API_KEY_ENCRYPTED, 'encrypted:legacy-key');
  } finally {
    if (previousKey === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = previousKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('API des réglages sans jamais renvoyer la clé', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-settings-api-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const previousKey = process.env.MISTRAL_API_KEY;
  delete process.env.MISTRAL_API_KEY;
  const { api, close } = await makeTestServer({
    settingsPath,
    updateSettings: (filePath, key) => updateMistralApiKey(filePath, key, { encrypt, platform: 'win32' }),
  });
  try {
    const initial = await (await api('/api/settings')).json();
    assert.equal(initial.mistralConfigured, false);

    const saved = await api('/api/settings/mistral', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'fake-api-key' }),
    });
    assert.equal(saved.status, 200);
    const savedData = await saved.json();
    assert.equal(savedData.mistralConfigured, true);
    assert.equal(savedData.persistent, true);
    assert.equal(savedData.apiKey, undefined);

    const current = await (await api('/api/settings')).json();
    assert.equal(current.mistralConfigured, true);
    assert.equal(current.apiKey, undefined);

    const removed = await api('/api/settings/mistral', { method: 'DELETE' });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).mistralConfigured, false);

    const invalid = await api('/api/settings/mistral', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(invalid.status, 400);
  } finally {
    await close();
    if (previousKey === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = previousKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
