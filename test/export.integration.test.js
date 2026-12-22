import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportClips } from '../lib/export.js';
import { probeVideo } from '../lib/video.js';
import { resolveUpload } from '../lib/upload.js';
import { makeTestServer } from '../test-support/helpers.js';

const execFileAsync = promisify(execFile);
const ffmpegAvailable = await execFileAsync('ffmpeg', ['-version']).then(() => true).catch(() => false);

test('exports FFmpeg uniques et non destructifs', { skip: !ffmpegAvailable, timeout: 60000 }, async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-'));
  const source = path.join(tempDir, 'source.mp4');
  const outDir = path.join(tempDir, 'shorts');
  try {
    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
    ], { timeout: 30000 });
    await fs.mkdir(outDir, { recursive: true });
    const existing = path.join(outDir, 'short-1.mp4');
    await fs.writeFile(existing, 'keep existing');
    const plan = { clips: [{ start: 0, end: 1 }] };
    const first = await exportClips({ plan, video: source, outDir, quality: '720', exportId: '0123456789abcdef' });
    assert.equal(first.length, 1);
    assert.match(path.basename(first[0]), /^short-0123456789abcdef-1\.mp4$/);
    await assert.rejects(
      exportClips({ plan, video: source, outDir, quality: '720', exportId: '0123456789abcdef' }),
      (error) => error.statusCode === 409,
    );
    assert.equal(await fs.readFile(existing, 'utf8'), 'keep existing');
    const second = await exportClips({ plan, video: source, outDir, quality: '720', exportId: 'fedcba9876543210' });
    assert.notEqual(path.basename(first[0]), path.basename(second[0]));
    const multiple = await exportClips({
      plan: { clips: [{ start: 0, end: 1 }, { start: 1, end: 2 }] },
      video: source,
      outDir,
      quality: '720',
      exportId: 'aaaaaaaaaaaaaaaa',
    });
    assert.equal(multiple.length, 2);
    assert.deepEqual(multiple.map((filePath) => path.basename(filePath)), [
      'short-aaaaaaaaaaaaaaaa-1.mp4',
      'short-aaaaaaaaaaaaaaaa-2.mp4',
    ]);

    const uploadServer = await makeTestServer({
      uploadDir: path.join(tempDir, 'uploads'),
      shortsDir: outDir,
      settingsPath: path.join(tempDir, 'settings.json'),
      validateVideo: probeVideo,
    });
    try {
      const response = await uploadServer.api('/api/upload?name=source.mp4', {
        method: 'POST',
        body: await fs.readFile(source),
      });
      assert.equal(response.status, 201);
      const uploaded = await response.json();
      const stored = await resolveUpload(path.join(tempDir, 'uploads'), uploaded.uploadId);
      assert.ok((await fs.stat(stored.path)).size > 0);
      assert.equal('path' in uploaded, false);
    } finally {
      await uploadServer.close();
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
