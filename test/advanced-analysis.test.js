import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo } from '../lib/analyze.js';

const ENV_KEYS = ['AI_PROVIDER', 'MISTRAL_API_KEY', 'GEMINI_API_KEY'];

async function withCleanAi(run) {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  try {
    return await run();
  } finally {
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  }
}

test('des sous-titres importés remplacent la transcription YouTube ou Whisper', async () => {
  await withCleanAi(async () => {
    let externalCalled = false;
    const result = await analyzeVideo({
      url: '',
      video: '/tmp/local.mp4',
      target: 15,
      count: 1,
      localTranscription: true,
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      transcript: async () => { externalCalled = true; },
      transcribeLocal: async () => { externalCalled = true; },
      subtitle: '1\n00:00:00,000 --> 00:00:08,000\nAttention secret incroyable : regardez cette astuce pour réussir aujourd’hui\n\n2\n00:00:10,000 --> 00:00:18,000\nVoici une explication détaillée avec plusieurs mots pour analyser le contenu\n',
      subtitleName: 'local.srt',
    });
    assert.equal(externalCalled, false);
    assert.equal(result.transcriptionMode, 'subtitles');
    assert.equal(result.plan.subtitleFormat, 'srt');
    assert.ok(result.clips.some((clip) => clip.text.includes('Attention')));
  });
});

test('la détection des silences affine les clips et reste optionnelle', async () => {
  await withCleanAi(async () => {
    let called = false;
    const result = await analyzeVideo({
      url: '',
      video: '/tmp/local.mp4',
      target: 40,
      count: 1,
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      detectSilences: true,
      silenceDetector: async () => {
        called = true;
        return [{ start: 10, end: 12, duration: 2 }];
      },
    });
    assert.equal(called, true);
    assert.equal(result.clips.length, 2);
    assert.match(result.notice, /silences FFmpeg/);
  });
});

test('la détection des scènes affine les coupes quand elle est activée', async () => {
  await withCleanAi(async () => {
    let called = false;
    const result = await analyzeVideo({
      url: '',
      video: '/tmp/local.mp4',
      target: 40,
      count: 1,
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      detectScenes: true,
      sceneDetector: async () => {
        called = true;
        return [{ start: 20 }];
      },
    });
    assert.equal(called, true);
    assert.equal(result.clips.length, 2);
    assert.match(result.notice, /changements de scène/);
  });
});
