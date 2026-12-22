import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPlan, deletePlan, getPlan, listPlans, planSummary, updatePlan } from '../lib/plans.js';

test('les plans sont persistés, modifiables et supprimables sans chemin vidéo', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-plans-'));
  const directory = path.join(tempDir, 'plans');
  const plan = {
    duration: 120,
    mode: 'local',
    clips: [{ start: 0, end: 10, title: 'Premier', text: 'Texte un' }, { start: 20, end: 30, title: 'Second', text: 'Texte deux' }],
  };
  try {
    const created = await createPlan(directory, { plan, uploadId: 'a'.repeat(16), name: 'video.mp4' });
    assert.match(created.id, /^[a-f0-9]{32}$/);
    assert.equal((await getPlan(directory, created.id)).name, 'video.mp4');
    assert.equal((await listPlans(directory)).length, 1);
    assert.equal(planSummary(created).clipCount, 2);
    const updated = await updatePlan(directory, created.id, { clips: [plan.clips[1], plan.clips[0]] });
    assert.equal(updated.clips[0].start, 20);
    const stored = await fs.readFile(path.join(directory, `${created.id}.json`), 'utf8');
    assert.equal(stored.includes(tempDir), false);
    assert.equal(stored.includes('/chemin'), false);
    await deletePlan(directory, created.id);
    assert.equal(await getPlan(directory, created.id), null);
    assert.equal((await listPlans(directory)).length, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('un identifiant de plan invalide est refusé', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-plans-invalid-'));
  try {
    await assert.rejects(getPlan(tempDir, '../secret'), (error) => error.statusCode === 400);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
