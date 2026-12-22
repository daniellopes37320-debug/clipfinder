import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSilences, parseSilenceDetect, refineClipsWithSilences } from '../lib/silence.js';

test('FFmpeg silencedetect est converti en intervalles exploitables', async () => {
  const output = '[silencedetect] silence_start: 10.5\n[silencedetect] silence_end: 13.25 | silence_duration: 2.75';
  assert.deepEqual(parseSilenceDetect(output), [{ start: 10.5, end: 13.25, duration: 2.75 }]);
  const result = await detectSilences('/tmp/video.mp4', {
    exec: async (command, args) => {
      assert.equal(command, 'ffmpeg');
      assert.ok(args.includes('silencedetect=noise=-35dB:duration=1.5'));
      return { stderr: output };
    },
  });
  assert.equal(result.length, 1);
});

test('les silences divisent les clips en passages non silencieux', () => {
  const clips = [{ start: 0, end: 30, title: 'Clip', text: 'Texte' }];
  const refined = refineClipsWithSilences(clips, [{ start: 10, end: 12 }, { start: 25, end: 27 }]);
  assert.equal(refined.length, 2);
  assert.deepEqual(refined.map((clip) => [clip.start, clip.end]), [[0, 10], [12, 25]]);
  assert.ok(refined.every((clip) => clip.end - clip.start >= 5));
});
