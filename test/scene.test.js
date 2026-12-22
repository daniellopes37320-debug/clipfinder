import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSceneChanges, parseSceneChanges, refineClipsWithSceneChanges } from '../lib/scene.js';

test('FFmpeg scene detection est converti en temps uniques et triés', async () => {
  const output = '[showinfo] pts_time:12.5\n[showinfo] pts_time:3.25\n[showinfo] pts_time:12.5';
  assert.deepEqual(parseSceneChanges(output), [{ start: 3.25 }, { start: 12.5 }]);
  const result = await detectSceneChanges('/tmp/video.mp4', {
    exec: async (command, args) => {
      assert.equal(command, 'ffmpeg');
      assert.ok(args.some((arg) => String(arg).includes('gt(scene,0.35)')));
      return { stderr: output };
    },
  });
  assert.equal(result.length, 2);
});

test('les changements de scène divisent les clips en segments exploitables', () => {
  const refined = refineClipsWithSceneChanges([{ start: 0, end: 30, title: 'Clip' }], [10, 20]);
  assert.deepEqual(refined.map((clip) => [clip.start, clip.end]), [[0, 10], [10, 20], [20, 30]]);
});
