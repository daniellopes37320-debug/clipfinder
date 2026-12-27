import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo } from '../lib/analyze.js';

test('une vidéo locale utilise l’estimation par durée', async () => {
  const result = await analyzeVideo({
    url: '',
    video: '/tmp/local-video.mp4',
    target: 15,
    count: 1,
    probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
  });
  assert.equal(result.transcriptionMode, 'none');
  assert.equal(result.plan.transcription, undefined);
  assert.ok(result.clips.length > 0);
  assert.ok(result.clips.every((clip) => clip.text === ''));
});

test('les anciennes options de transcription locale sont ignorées', async () => {
  let localCalled = false;
  const result = await analyzeVideo({
    url: '',
    video: '/tmp/local-video.mp4',
    localTranscription: true,
    transcribeLocal: async () => {
      localCalled = true;
      return [];
    },
    probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
  });
  assert.equal(localCalled, false);
  assert.equal(result.transcriptionMode, 'none');
  assert.equal(result.plan.transcription, undefined);
});

test('une transcription YouTube absente ne déclenche aucun repli local', async () => {
  await assert.rejects(analyzeVideo({
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    video: '/tmp/local-video.mp4',
    probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
    transcript: async () => { throw new Error('indisponible'); },
  }), (error) => error.statusCode === 422 && /sous-titres/.test(error.message));
});
