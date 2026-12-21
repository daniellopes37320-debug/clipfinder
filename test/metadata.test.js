import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestServer } from '../test-support/helpers.js';
import { createLocalMetadata, normalizeMetadata } from '../lib/metadata.js';

test('génération locale d’un titre, d’une description et de hashtags', () => {
  const result = createLocalMetadata(
    'Attention secret incroyable : regardez cette astuce pour réussir !',
    'Astuce secrète',
  );
  assert.ok(result.title.length > 0 && result.title.length <= 100);
  assert.match(result.description, /Attention/);
  assert.ok(result.hashtags.includes('#Shorts'));
  assert.ok(result.hashtags.length <= 5);
});

test('normalisation des métadonnées IA et déduplication des hashtags', () => {
  const result = normalizeMetadata({
    title: 'Titre généré',
    description: 'Description générée',
    hashtags: ['#Test', '#test', '#Another'],
  }, 'Un extrait de transcription.', 'Titre source');
  assert.equal(result.title, 'Titre généré');
  assert.equal(result.description, 'Description générée');
  assert.deepEqual(result.hashtags, ['#Test', '#Another']);
});

test('endpoint de métadonnées et validation des requêtes', async () => {
  let received = null;
  const { api, close } = await makeTestServer({
    generateMetadata: async (input) => {
      received = input;
      return {
        title: 'Titre',
        description: 'Description',
        hashtags: ['#Shorts', '#Test'],
        mode: 'local',
        notice: '',
      };
    },
  });
  try {
    const response = await api('/api/metadata', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ excerpt: 'Extrait à analyser', title: 'Titre source' }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.title, 'Titre');
    assert.deepEqual(data.hashtags, ['#Shorts', '#Test']);
    assert.equal(received.excerpt, 'Extrait à analyser');
    assert.equal(received.fallbackTitle, 'Titre source');

    const invalid = await api('/api/metadata', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(invalid.status, 400);
    const malformed = await api('/api/metadata', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(malformed.status, 400);
    const wrongType = await api('/api/metadata', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongType.status, 415);
  } finally {
    await close();
  }
});
