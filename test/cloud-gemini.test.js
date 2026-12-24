import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeVideo } from '../lib/analyze.js';
import { generateVideoMetadata } from '../lib/metadata.js';
import { makeTestServer } from '../test-support/helpers.js';
import {
  resetAiRateLimit,
  resetAutomaticGeminiModelCache,
  testGeminiConnection,
} from '../lib/ai.js';

const ENV_KEYS = ['AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_TIMEOUT_MS'];

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot) {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

function clearEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

const subtitle = '1\n00:00:00,000 --> 00:00:08,000\nAttention secret incroyable : regardez cette astuce\n\n2\n00:00:10,000 --> 00:00:18,000\nUne explication détaillée pour analyser le contenu de la vidéo\n';

function geminiResponse(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  };
}

test('Gemini choisit automatiquement le meilleur modèle disponible', async () => {
  const snapshot = snapshotEnv();
  const originalFetch = globalThis.fetch;
  clearEnv();
  resetAiRateLimit();
  resetAutomaticGeminiModelCache();
  const calls = [];
  try {
    process.env.GEMINI_API_KEY = 'fake-cloud-key';
    globalThis.fetch = async (url) => {
      calls.push(url);
      if (url.endsWith('/models')) {
        return geminiResponse({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] });
      }
      return geminiResponse({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    };
    const result = await testGeminiConnection();
    assert.equal(result.provider, 'gemini');
    assert.equal(result.model, 'gemini-3.5-flash-lite');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /\/v1beta\/models$/);
    assert.match(calls[1], /models\/gemini-3\.5-flash-lite:generateContent/);
    assert.equal(calls.some((url) => url.includes('mistral')), false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snapshot);
    resetAiRateLimit();
    resetAutomaticGeminiModelCache();
  }
});

test('l’analyse cloud utilise Gemini sans repli local', async () => {
  const snapshot = snapshotEnv();
  const originalFetch = globalThis.fetch;
  clearEnv();
  resetAiRateLimit();
  resetAutomaticGeminiModelCache();
  const calls = [];
  try {
    process.env.AI_PROVIDER = 'mistral';
    process.env.MISTRAL_API_KEY = 'fake-mistral-key';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    globalThis.fetch = async (url) => {
      calls.push(url);
      if (url.endsWith('/models')) {
        return geminiResponse({ models: [{ name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] }] });
      }
      return geminiResponse({ candidates: [{ content: { parts: [{ text: '{"clips":[{"start":0,"end":10,"score":90,"title":"Cloud","reason":"Gemini"}]}' }] } }] });
    };
    const result = await analyzeVideo({
      cloudOnly: true,
      url: '',
      video: '/tmp/cloud-video.mp4',
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      subtitle,
      subtitleName: 'cloud.srt',
    });
    assert.equal(result.mode, 'gemini');
    assert.equal(result.plan.mode, 'gemini');
    assert.equal(result.clips[0].title, 'Cloud');
    assert.match(result.notice, /Gemini cloud terminée/);
    assert.equal(calls.some((url) => url.includes('mistral')), false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snapshot);
    resetAiRateLimit();
    resetAutomaticGeminiModelCache();
  }
});

test('l’analyse cloud refuse une clé absente ou une erreur Gemini sans clips locaux', async () => {
  const snapshot = snapshotEnv();
  const originalFetch = globalThis.fetch;
  clearEnv();
  resetAiRateLimit();
  resetAutomaticGeminiModelCache();
  try {
    await assert.rejects(analyzeVideo({
      cloudOnly: true,
      video: '/tmp/cloud-video.mp4',
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
    }), (error) => error.statusCode === 401);

    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    globalThis.fetch = async (url) => {
      if (url.endsWith('/models')) {
        return geminiResponse({ models: [{ name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] }] });
      }
      return { ok: false, status: 403, json: async () => ({ error: { message: 'Permission denied' } }) };
    };
    await assert.rejects(analyzeVideo({
      cloudOnly: true,
      video: '/tmp/cloud-video.mp4',
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      subtitle,
    }), (error) => error.statusCode === 401 && /Clé API Gemini invalide/.test(error.message));
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snapshot);
    resetAiRateLimit();
    resetAutomaticGeminiModelCache();
  }
});

test('les métadonnées cloud ne retournent pas de repli local sans clé', async () => {
  const snapshot = snapshotEnv();
  clearEnv();
  try {
    await assert.rejects(generateVideoMetadata({ excerpt: 'Extrait cloud', cloudOnly: true }), (error) => error.statusCode === 401);
  } finally {
    restoreEnv(snapshot);
  }
});

test('la route de test Gemini ne bascule pas vers un autre fournisseur', async () => {
  const snapshot = snapshotEnv();
  clearEnv();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-gemini-connection-'));
  const calls = [];
  const { api, close } = await makeTestServer({
    settingsPath: path.join(tempDir, 'settings.json'),
    testConnection: async (input) => {
      calls.push(input);
      return { provider: 'gemini', model: 'gemini-auto' };
    },
  });
  try {
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    const rejected = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'mistral' }),
    });
    assert.equal(rejected.status, 400);
    assert.equal(calls.length, 0);
    const response = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.provider, 'gemini');
    assert.equal(data.model, 'gemini-auto');
    assert.equal(data.message, 'Connexion Gemini réussie.');
    assert.equal(calls[0].provider, 'gemini');
    assert.equal(calls[0].automaticModel, true);
  } finally {
    await close();
    restoreEnv(snapshot);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('le test de connexion Gemini expire avec un message explicite', async () => {
  const snapshot = snapshotEnv();
  clearEnv();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-connection-timeout-'));
  const { api, close } = await makeTestServer({
    settingsPath: path.join(tempDir, 'settings.json'),
    connectionTimeoutMs: 20,
    testConnection: () => new Promise(() => {}),
  });
  try {
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    const response = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 504);
    assert.match((await response.json()).error, /Délai maximal atteint pour test de connexion Gemini/);
  } finally {
    await close();
    restoreEnv(snapshot);
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('une analyse qui ne répond pas expire au lieu de tourner indéfiniment', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-analysis-timeout-'));
  const uploadDir = path.join(tempDir, 'uploads');
  let analysisSignal;
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir: path.join(tempDir, 'plans'),
    settingsPath: path.join(tempDir, 'settings.json'),
    analysisTimeoutMs: 20,
    analyze: ({ signal }) => {
      analysisSignal = signal;
      return new Promise(() => {});
    },
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const response = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, subtitle }),
    });
    assert.equal(response.status, 504);
    assert.match((await response.json()).error, /Délai maximal atteint/);
    assert.equal(analysisSignal.aborted, true);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
