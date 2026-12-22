import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo } from '../lib/analyze.js';
import { httpError } from '../lib/errors.js';
import { normalizeLocalTranscript, parseWhisperText, timestampToSeconds } from '../lib/transcription.js';

const ENV_KEYS = ['AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY'];

function clearAiEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

test('Whisper local normalise les segments JSON et texte', () => {
  assert.equal(timestampToSeconds('00:01:02.500'), 62.5);
  const segments = normalizeLocalTranscript({ segments: [{ start: 0, end: 2.5, text: ' Bonjour ' }] }, 10);
  assert.deepEqual(segments, [{ start: 0, dur: 2.5, text: 'Bonjour' }]);
  const parsed = parseWhisperText('[00:00:00.000 --> 00:00:02.500] Bonjour le monde\n[00:00:03.000 --> 00:00:05.000] Deuxième phrase');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].start, 3);
});

test('une vidéo locale utilise Whisper quand l’option est activée', async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  clearAiEnv();
  let localCalled = false;
  try {
    const result = await analyzeVideo({
      url: '',
      video: '/tmp/local-video.mp4',
      target: 15,
      count: 1,
      localTranscription: true,
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      transcript: async () => { throw new Error('YouTube ne doit pas être appelé'); },
      transcribeLocal: async () => {
        localCalled = true;
        return [
          { start: 0, dur: 8, text: 'Attention secret incroyable : regardez cette astuce pour réussir aujourd’hui' },
          { start: 10, dur: 8, text: 'Voici une explication détaillée avec plusieurs mots pour analyser le contenu' },
        ];
      },
    });
    assert.equal(localCalled, true);
    assert.equal(result.transcriptionMode, 'local');
    assert.equal(result.plan.transcription, 'local');
    assert.ok(result.clips.some((clip) => clip.text.includes('Attention')));
  } finally {
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  }
});

test('Whisper indisponible conserve l’estimation par la durée avec une notice', async () => {
  const result = await analyzeVideo({
    url: '',
    video: '/tmp/local-video.mp4',
    localTranscription: true,
    probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
    transcribeLocal: async () => { throw httpError(503, 'Whisper absent'); },
  });
  assert.equal(result.transcriptionMode, 'none');
  assert.match(result.notice, /Whisper local est indisponible/);
  assert.ok(result.clips.every((clip) => clip.text === ''));
});
