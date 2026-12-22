import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo } from '../lib/analyze.js';
import { createDurationClips } from '../lib/highlights.js';

test('les segments de durée restent bornés et non chevauchants', () => {
  const clips = createDurationClips(120, 40, 3);
  assert.equal(clips.length, 3);
  clips.forEach((clip, index) => {
    assert.ok(clip.start >= 0);
    assert.ok(clip.end <= 120);
    assert.ok(clip.end - clip.start >= 1);
    if (index > 0) assert.ok(clip.start >= clips[index - 1].end);
  });
  assert.equal(createDurationClips(10, 40, 3).length, 1);
});

test('une vidéo locale peut être analysée sans lien YouTube', async () => {
  let transcriptCalled = false;
  const result = await analyzeVideo({
    url: '',
    video: '/tmp/local-video.mp4',
    probe: async () => ({ duration: 120, width: 1920, height: 1080 }),
    transcript: async () => {
      transcriptCalled = true;
      throw new Error('La transcription ne doit pas être demandée.');
    },
  });
  assert.equal(transcriptCalled, false);
  assert.equal(result.mode, 'local');
  assert.equal(result.retryable, false);
  assert.equal(result.clips.length, 3);
  assert.match(result.notice, /estimés à partir de la durée/);
  assert.equal(result.plan.videoId, undefined);
  assert.ok(result.clips.every((clip) => clip.text === ''));
});

test('une URL non YouTube reste rejetée', async () => {
  await assert.rejects(analyzeVideo({ url: 'https://example.com/video', video: '/tmp/local.mp4' }), (error) => error.statusCode === 400);
});
