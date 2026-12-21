import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTranscript } from '../lib/video.js';

test('la durée vidéo permet de distinguer secondes et millisecondes', () => {
  const milliseconds = normalizeTranscript([
    { offset: 0, duration: 2000, text: 'Un' },
    { offset: 2000, duration: 2000, text: 'Deux' },
  ], 120);
  assert.equal(milliseconds[1].start, 2);
  assert.equal(milliseconds[1].dur, 2);
  const seconds = normalizeTranscript([
    { offset: 0, duration: 2, text: 'Un' },
    { offset: 2, duration: 2, text: 'Deux' },
  ], 120);
  assert.equal(seconds[1].start, 2);
  assert.equal(seconds[1].dur, 2);
});

test('la transcription rejette les valeurs non finies ou négatives', () => {
  const segments = normalizeTranscript([
    { offset: 0, duration: 2000, text: 'Valide' },
    { offset: -1, duration: 2000, text: 'Négatif' },
    { offset: 2, duration: Number.NaN, text: 'NaN' },
    { offset: 4, duration: -2, text: 'Durée négative' },
    { offset: 6, duration: 2000, text: '' },
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].text, 'Valide');
  assert.equal(segments[0].start, 0);
  assert.equal(segments[0].dur, 2);
});
