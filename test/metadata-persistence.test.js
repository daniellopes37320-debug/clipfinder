import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizePlanClips } from '../lib/clips.js';
import { createPlan, getPlan, updatePlan } from '../lib/plans.js';

test('les métadonnées sont normalisées et persistées avec le plan', async () => {
  const clips = normalizePlanClips([{
    start: 0,
    end: 10,
    metadata: { title: 'Titre', description: 'Description', hashtags: ['#Test', '#test', '#Another'] },
  }]);
  assert.deepEqual(clips[0].metadata.hashtags, ['#Test', '#Another']);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-metadata-plan-'));
  try {
    const created = await createPlan(tempDir, { plan: { duration: 30, clips }, uploadId: 'a'.repeat(16), name: 'video.mp4' });
    const updated = await updatePlan(tempDir, created.id, {
      clips: [{ ...clips[0], metadata: { title: 'Titre modifié', description: 'Nouvelle description', hashtags: '#Nouveau #Shorts' } }],
    });
    assert.equal(updated.clips[0].metadata.title, 'Titre modifié');
    assert.deepEqual(updated.clips[0].metadata.hashtags, ['#Nouveau', '#Shorts']);
    assert.equal((await getPlan(tempDir, created.id)).clips[0].metadata.description, 'Nouvelle description');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
