import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { httpError } from '../lib/errors.js';
import { resetAiRateLimit, testAiConnection } from '../lib/ai.js';

const ENV_KEYS = ['AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY'];

test('le test IA essaye l’autre fournisseur et persiste la bascule', async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-connection-'));
  const calls = [];
  let switchedProvider = null;
  process.env.AI_PROVIDER = 'mistral';
  process.env.MISTRAL_API_KEY = 'fake-mistral';
  process.env.GEMINI_API_KEY = 'fake-gemini';
  const { api, close } = await makeTestServer({
    settingsPath: path.join(tempDir, 'settings.json'),
    testConnection: async ({ provider, model }) => {
      calls.push({ provider, model });
      if (provider === 'mistral') throw httpError(401, 'Clé Mistral invalide.');
      return { provider, model: model || 'gemini-test' };
    },
    setProvider: async (filePath, provider) => {
      switchedProvider = provider;
      process.env.AI_PROVIDER = provider;
    },
  });
  try {
    const response = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'mistral', model: 'mistral-test' }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.provider, 'gemini');
    assert.equal(data.fallback, true);
    assert.equal(switchedProvider, 'gemini');
    assert.deepEqual(calls, [{ provider: 'mistral', model: 'mistral-test' }, { provider: 'gemini', model: undefined }]);
    assert.equal(JSON.stringify(data).includes('fake'), false);
  } finally {
    await close();
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('le test IA utilise le fournisseur et le modèle demandés', async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  for (const key of ENV_KEYS) delete process.env[key];
  resetAiRateLimit();
  let request = null;
  try {
    process.env.MISTRAL_API_KEY = 'fake-mistral';
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
      };
    };
    const result = await testAiConnection({ provider: 'mistral', model: 'mistral-test' });
    assert.equal(result.provider, 'mistral');
    assert.equal(result.model, 'mistral-test');
    assert.equal(request.url, 'https://api.mistral.ai/v1/chat/completions');
    assert.equal(JSON.parse(request.options.body).model, 'mistral-test');
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
    resetAiRateLimit();
  }
});
