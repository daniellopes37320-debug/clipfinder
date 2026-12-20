import test from 'node:test';
import assert from 'node:assert/strict';
import { extractVideoId, normalizeTranscript } from '../lib/video.js';
import { findHighlights, normalizeAiClips } from '../lib/highlights.js';
import { computeCrop } from '../lib/export.js';

test('extractVideoId accepte les formats YouTube courants', () => {
  assert.equal(extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://example.com'), null);
});

test('normalizeTranscript convertit les millisecondes et les entités HTML', () => {
  const segments = normalizeTranscript([
    { text: ' Bonjour &amp; salut ', offset: 0, duration: 2000 },
    { text: 'Monde', offset: 2000, duration: 2000 },
  ]);
  assert.deepEqual(segments, [
    { start: 0, dur: 2, text: 'Bonjour & salut' },
    { start: 2, dur: 2, text: 'Monde' },
  ]);
});

test('computeCrop produit un cadrage vertical centré', () => {
  assert.deepEqual(computeCrop(1920, 1080), { cropW: 608, cropH: 1080, x: 656, y: 0 });
  assert.deepEqual(computeCrop(1080, 1920), { cropW: 1080, cropH: 1920, x: 0, y: 0 });
});

test('findHighlights retourne des clips bornés et non chevauchants', () => {
  const segments = Array.from({ length: 60 }, (_, index) => ({
    start: index * 2,
    dur: 2,
    text: index === 10
      ? 'Attention secret incroyable : regardez ceci !'
      : 'ceci est une phrase normale avec du texte et du rythme.',
  }));
  const clips = findHighlights(segments, 120, 40, 3);
  assert.ok(clips.length > 0 && clips.length <= 3);
  for (const clip of clips) {
    assert.ok(clip.start >= 0);
    assert.ok(clip.end <= 120);
    assert.ok(clip.end > clip.start);
  }
  for (let i = 0; i < clips.length; i += 1) {
    for (let j = i + 1; j < clips.length; j += 1) {
      assert.ok(clips[i].end <= clips[j].start || clips[j].end <= clips[i].start);
    }
  }
});

test('normalizeAiClips filtre les chevauchements et les bornes invalides', () => {
  const clips = normalizeAiClips([
    { start: 10, end: 50, score: 90, title: 'A' },
    { start: 20, end: 60, score: 80, title: 'B' },
    { start: 200, end: 300, score: 70, title: 'C' },
  ], 100, 3);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].title, 'A');
});
