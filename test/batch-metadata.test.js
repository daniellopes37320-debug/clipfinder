import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestServer } from '../test-support/helpers.js';
import { generateVideoMetadataBatch } from '../lib/metadata.js';
import { resetAiRateLimit } from '../lib/ai.js';

const ENV_KEYS = ['AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY', 'MISTRAL_MODEL', 'GEMINI_MODEL'];

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot) {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

test('les métadonnées groupées fonctionnent aussi en local', async () => {
  const snapshot = snapshotEnv();
  for (const key of ENV_KEYS) delete process.env[key];
  try {
    const result = await generateVideoMetadataBatch({
      clips: [
        { text: 'Attention secret incroyable : regardez cette astuce !', title: 'Astuce' },
        { excerpt: 'Une deuxième transcription pour le deuxième clip.', title: 'Deux' },
      ],
    });
    assert.equal(result.results.length, 2);
    assert.equal(result.results[0].index, 0);
    assert.equal(result.results[1].index, 1);
    assert.equal(result.mode, 'local');
  } finally {
    restoreEnv(snapshot);
  }
});

test('une seule requête IA alimente les métadonnées de plusieurs clips', async () => {
  const snapshot = snapshotEnv();
  const originalFetch = globalThis.fetch;
  for (const key of ENV_KEYS) delete process.env[key];
  resetAiRateLimit();
  let calls = 0;
  try {
    process.env.AI_PROVIDER = 'mistral';
    process.env.MISTRAL_API_KEY = 'fake-key';
    globalThis.fetch = async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ items: [
            { index: 0, title: 'Titre un', description: 'Description un', hashtags: ['#Un'] },
            { index: 1, title: 'Titre deux', description: 'Description deux', hashtags: ['#Deux'] },
          ] }) } }],
        }),
      };
    };
    const result = await generateVideoMetadataBatch({
      clips: [{ text: 'Premier extrait', title: 'Un' }, { text: 'Second extrait', title: 'Deux' }],
    });
    assert.equal(calls, 1);
    assert.equal(result.mode, 'mistral');
    assert.deepEqual(result.results.map((item) => item.title), ['Titre un', 'Titre deux']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snapshot);
    resetAiRateLimit();
  }
});

test('l’endpoint groupé valide les clips et transmet les extraits', async () => {
  let received = null;
  const { api, close } = await makeTestServer({
    generateMetadataBatch: async ({ clips }) => {
      received = clips;
      return { results: [{ index: 0, title: 'Titre', description: 'Description', hashtags: ['#Shorts'] }], mode: 'local', notice: '' };
    },
  });
  try {
    const response = await api('/api/metadata/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clips: [{ text: 'Extrait un', title: 'Un' }, { text: 'Extrait deux', title: 'Deux' }] }),
    });
    assert.equal(response.status, 200);
    assert.equal(received.length, 2);
    assert.equal(received[0].excerpt, 'Extrait un');
    assert.equal(received[0].fallbackTitle, 'Un');
    const invalid = await api('/api/metadata/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clips: [] }),
    });
    assert.equal(invalid.status, 400);
  } finally {
    await close();
  }
});
