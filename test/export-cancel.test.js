import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportClips } from '../lib/export.js';

test('une annulation conserve les clips déjà terminés et nettoie le temporaire', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-export-cancel-'));
  const outDir = path.join(tempDir, 'shorts');
  const controller = new AbortController();
  const exportId = 'a'.repeat(16);
  try {
    await assert.rejects(exportClips({
      plan: { clips: [{ start: 0, end: 10 }, { start: 20, end: 30 }] },
      video: '/tmp/source.mp4',
      outDir,
      exportId,
      signal: controller.signal,
      probe: async () => ({ duration: 60, width: 1920, height: 1080 }),
      exec: async (command, args) => {
        assert.equal(command, 'ffmpeg');
        await fs.writeFile(args[args.length - 1], 'encoded');
      },
      onProgress: ({ completed }) => {
        if (completed === 1) controller.abort();
      },
    }), (error) => error.statusCode === 409 && error.partialOutputs?.length === 1);
    const files = await fs.readdir(outDir);
    assert.deepEqual(files, [`short-${exportId}-1.mp4`]);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
