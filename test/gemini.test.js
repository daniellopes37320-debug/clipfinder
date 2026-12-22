import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { aiNotice, geminiFetch, getAiModel, resetAiRateLimit } from '../lib/ai.js';
import { generateVideoMetadata } from '../lib/metadata.js';
import { loadSettings, setAiModel, setAiProvider, updateGeminiApiKey, updateMistralApiKey } from '../lib/settings.js';

const ENV_KEYS = [
  'AI_PROVIDER',
  'MISTRAL_API_KEY',
  'GEMINI_API_KEY',
  'MISTRAL_MODEL',
  'GEMINI_MODEL',
  'MISTRAL_TIMEOUT_MS',
  'GEMINI_TIMEOUT_MS',
];

const encrypt = async (value) => `encrypted:${value}`;
const decrypt = async (value) => value.replace(/^encrypted:/, '');

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot) {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

function clearAiEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

test('le modèle Gemini par défaut est disponible et reste configurable', () => {
  const env = snapshotEnv();
  clearAiEnv();
  try {
    process.env.AI_PROVIDER = 'gemini';
    assert.equal(getAiModel(), 'gemini-3-flash-preview');
    process.env.GEMINI_MODEL = 'modele-personnalise';
    assert.equal(getAiModel(), 'modele-personnalise');
  } finally {
    restoreEnv(env);
  }
});

test('Gemini reçoit la requête JSON et produit des métadonnées', async () => {
  const env = snapshotEnv();
  const originalFetch = globalThis.fetch;
  clearAiEnv();
  resetAiRateLimit();
  try {
    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    process.env.GEMINI_MODEL = 'gemini-test';
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"title":"Titre Gemini","description":"Description Gemini","hashtags":["#Gemini"]}' }] } }],
        }),
      };
    };

    const result = await generateVideoMetadata({ excerpt: 'Extrait à analyser', fallbackTitle: 'Titre source' });
    assert.equal(result.mode, 'gemini');
    assert.equal(result.provider, 'gemini');
    assert.equal(result.model, 'gemini-test');
    assert.equal(result.title, 'Titre Gemini');
    assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
    assert.equal(request.options.headers['x-goog-api-key'], 'fake-gemini-key');
    const body = JSON.parse(request.options.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.match(body.contents[0].parts[0].text, /Extrait à analyser/);
    assert.match(body.contents[0].parts[0].text, /JSON valide/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(env);
    resetAiRateLimit();
  }
});

test('une erreur Gemini est expliquée et utilise le repli local', async () => {
  const env = snapshotEnv();
  const originalFetch = globalThis.fetch;
  clearAiEnv();
  resetAiRateLimit();
  try {
    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    globalThis.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { code: 403, message: 'Permission denied' } }),
    });

    await assert.rejects(geminiFetch('https://generativelanguage.googleapis.com/test'), (error) => {
      return error.provider === 'gemini' && error.apiStatus === 403 && error.statusCode === 403;
    });
    const result = await generateVideoMetadata({ excerpt: 'Extrait de test' });
    assert.equal(result.mode, 'local');
    assert.match(result.notice, /Clé ou accès Gemini invalide/);
    assert.match(aiNotice({ provider: 'gemini', apiStatus: 404 }), /Modèle Gemini introuvable/);
    assert.match(aiNotice({ provider: 'gemini', apiStatus: 503 }), /temporairement indisponible/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(env);
    resetAiRateLimit();
  }
});

test('les clés Mistral et Gemini sont distinctes, chiffrées et rechargées', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-gemini-settings-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const env = snapshotEnv();
  clearAiEnv();
  try {
    await updateMistralApiKey(settingsPath, 'fake-mistral-key', { encrypt, platform: 'win32' });
    await updateGeminiApiKey(settingsPath, 'fake-gemini-key', { encrypt, platform: 'win32' });
    await setAiProvider(settingsPath, 'gemini');

    const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
    assert.equal(saved.MISTRAL_API_KEY, undefined);
    assert.equal(saved.GEMINI_API_KEY, undefined);
    assert.equal(saved.MISTRAL_API_KEY_ENCRYPTED, 'encrypted:fake-mistral-key');
    assert.equal(saved.GEMINI_API_KEY_ENCRYPTED, 'encrypted:fake-gemini-key');
    assert.equal(saved.AI_PROVIDER, 'gemini');

    delete process.env.MISTRAL_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.AI_PROVIDER;
    const loaded = await loadSettings(settingsPath, { decrypt, encrypt, platform: 'win32' });
    assert.equal(process.env.MISTRAL_API_KEY, 'fake-mistral-key');
    assert.equal(process.env.GEMINI_API_KEY, 'fake-gemini-key');
    assert.equal(process.env.AI_PROVIDER, 'gemini');
    assert.equal(loaded.provider, 'gemini');
    assert.equal(loaded.persistent, true);
  } finally {
    restoreEnv(env);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('les routes Gemini et fournisseur ne renvoient jamais la clé', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-gemini-api-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const env = snapshotEnv();
  clearAiEnv();
  const { api, close } = await makeTestServer({
    settingsPath,
    updateSettings: (filePath, key) => updateMistralApiKey(filePath, key, { encrypt, platform: 'win32' }),
    updateGeminiSettings: (filePath, key) => updateGeminiApiKey(filePath, key, { encrypt, platform: 'win32' }),
    setProvider: (filePath, provider) => setAiProvider(filePath, provider),
  });
  try {
    const initial = await (await api('/api/settings')).json();
    assert.equal(initial.aiProvider, 'mistral');
    assert.equal(initial.geminiConfigured, false);

    const saved = await api('/api/settings/gemini', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'fake-gemini-key' }),
    });
    assert.equal(saved.status, 200);
    const savedData = await saved.json();
    assert.equal(savedData.geminiConfigured, true);
    assert.equal(savedData.persistent, true);
    assert.equal(savedData.apiKey, undefined);

    const provider = await api('/api/settings/provider', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini' }),
    });
    assert.equal(provider.status, 200);
    assert.equal((await provider.json()).aiProvider, 'gemini');

    const current = await (await api('/api/settings')).json();
    assert.equal(current.aiProvider, 'gemini');
    assert.equal(current.geminiConfigured, true);
    assert.equal(current.mistralConfigured, false);
    assert.equal(JSON.stringify(current).includes('fake-gemini-key'), false);

    const invalid = await api('/api/settings/provider', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'other' }),
    });
    assert.equal(invalid.status, 400);

    const removed = await api('/api/settings/gemini', { method: 'DELETE' });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).geminiConfigured, false);
  } finally {
    await close();
    restoreEnv(env);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('le modèle Gemini est persisté et rechargé', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-model-settings-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const env = snapshotEnv();
  clearAiEnv();
  try {
    await setAiModel(settingsPath, 'gemini', 'gemini-test-model');
    assert.equal(process.env.GEMINI_MODEL, 'gemini-test-model');
    assert.equal(JSON.parse(await fs.readFile(settingsPath, 'utf8')).GEMINI_MODEL, 'gemini-test-model');
    delete process.env.GEMINI_MODEL;
    await loadSettings(settingsPath, { decrypt, encrypt, platform: 'win32' });
    assert.equal(process.env.GEMINI_MODEL, 'gemini-test-model');
  } finally {
    restoreEnv(env);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('la route de modèle valide et expose les modèles sans secret', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-model-api-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const env = snapshotEnv();
  clearAiEnv();
  const { api, close } = await makeTestServer({
    settingsPath,
    setModel: (filePath, provider, model) => setAiModel(filePath, provider, model),
  });
  try {
    const initial = await (await api('/api/settings')).json();
    assert.equal(initial.models.gemini, 'gemini-3-flash-preview');
    const saved = await api('/api/settings/model', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini', model: 'gemini-test-model' }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).model, 'gemini-test-model');
    const current = await (await api('/api/settings')).json();
    assert.equal(current.models.gemini, 'gemini-test-model');
    const invalid = await api('/api/settings/model', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini', model: 'bad\nmodel' }),
    });
    assert.equal(invalid.status, 400);
    const invalidProvider = await api('/api/settings/model', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: '__proto__', model: 'gemini-valid' }),
    });
    assert.equal(invalidProvider.status, 400);
  } finally {
    await close();
    restoreEnv(env);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('les mutations concurrentes des réglages ne se perdent pas', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-settings-race-'));
  const settingsPath = path.join(tempDir, 'settings.json');
  const env = snapshotEnv();
  clearAiEnv();
  try {
    await Promise.all([
      setAiProvider(settingsPath, 'gemini'),
      setAiModel(settingsPath, 'gemini', 'gemini-concurrent'),
      updateGeminiApiKey(settingsPath, 'fake-key', { encrypt, platform: 'win32' }),
    ]);
    const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
    assert.equal(saved.AI_PROVIDER, 'gemini');
    assert.equal(saved.GEMINI_MODEL, 'gemini-concurrent');
    assert.equal(saved.GEMINI_API_KEY_ENCRYPTED, 'encrypted:fake-key');
  } finally {
    restoreEnv(env);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
