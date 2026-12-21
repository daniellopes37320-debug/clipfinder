import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAiRateLimit, resetAiRateLimit } from '../lib/ai.js';
import { normalizeAiClips } from '../lib/highlights.js';
import { generateVideoMetadata } from '../lib/metadata.js';

test('limite de fréquence des appels IA', () => {
  resetAiRateLimit();
  try {
    assertAiRateLimit({ maxPerMinute: 2 });
    assertAiRateLimit({ maxPerMinute: 2 });
    assert.throws(() => assertAiRateLimit({ maxPerMinute: 2 }), (error) => error.statusCode === 429);
  } finally {
    resetAiRateLimit();
  }
});

test('rejet des clips IA avec bornes ou valeurs invalides', () => {
  const clips = normalizeAiClips([
    { start: 0, end: 10, title: 'Valide' },
    { start: Number.NaN, end: 20, title: 'NaN' },
    { start: -5, end: 20, title: 'Négatif' },
    { start: 20, end: 200, title: 'Hors vidéo' },
    { start: 30, end: 31, title: 'Trop court' },
  ], 100, 3);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].title, 'Valide');
});

test('les clips IA restent dans les bornes après arrondi', () => {
  const clips = normalizeAiClips([{ start: 90, end: 100.5, title: 'Fin' }], 100.5, 1);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].end, 100);
  assert.ok(clips[0].end <= 100.5);
});

test('timeout Mistral et repli local', async () => {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.MISTRAL_API_KEY;
  const previousTimeout = process.env.MISTRAL_TIMEOUT_MS;
  resetAiRateLimit();
  try {
    process.env.MISTRAL_API_KEY = 'fake-key';
    process.env.MISTRAL_TIMEOUT_MS = '10';
    globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout simulé')), 50);
      options.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      }, { once: true });
    });
    const result = await generateVideoMetadata({ excerpt: 'Extrait de test' });
    assert.equal(result.mode, 'local');
    assert.match(result.notice, /IA indisponible/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = previousKey;
    if (previousTimeout === undefined) delete process.env.MISTRAL_TIMEOUT_MS;
    else process.env.MISTRAL_TIMEOUT_MS = previousTimeout;
    resetAiRateLimit();
  }
});
