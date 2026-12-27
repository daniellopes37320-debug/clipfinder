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

test('l’analyse locale sans transcription YouTube estime les moments depuis la durée', async () => {
  await withCleanAi(async () => {
    const result = await analyzeVideo({
      url: '',
      video: '/tmp/local.mp4',
      target: 15,
      count: 1,
      probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
      transcript: async () => { throw new Error('unused'); },
    });
    assert.equal(result.transcriptionMode, 'none');
    assert.equal(result.plan.transcription, undefined);
    assert.ok(result.clips.length > 0);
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
