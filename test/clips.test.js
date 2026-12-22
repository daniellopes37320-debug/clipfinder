import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';
import { normalizePlanClips } from '../lib/clips.js';

test('la validation des clips édités borne les temps et les métadonnées', () => {
  const clips = normalizePlanClips([
    { start: 2.5, end: 12.5, title: 'Édité', text: 'Texte', score: 140, metadata: { title: 'Titre', description: 'Description', hashtags: ['#Test'] } },
  ], { duration: 30 });
  assert.equal(clips[0].start, 2.5);
  assert.equal(clips[0].end, 12.5);
  assert.equal(clips[0].score, 100);
  assert.deepEqual(clips[0].metadata, { title: 'Titre', description: 'Description', hashtags: ['#Test'] });
  assert.throws(() => normalizePlanClips([{ start: 0, end: 31 }], { duration: 30 }), (error) => error.statusCode === 400);
  assert.throws(() => normalizePlanClips([{ start: 4, end: 4 }]), (error) => error.statusCode === 400);
  assert.throws(() => normalizePlanClips([]), (error) => error.statusCode === 400);
});

test('l’export accepte l’ordre, les temps et les suppressions des clips modifiés', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-clips-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const shortsDir = path.join(tempDir, 'shorts');
  const originalClips = [
    { start: 0, end: 10, title: 'Premier', text: 'Premier texte' },
    { start: 20, end: 30, title: 'Second', text: 'Second texte' },
  ];
  let exportedPlan = null;
  const { api, close } = await makeTestServer({
    uploadDir,
    shortsDir,
    analyze: async () => ({
      plan: { duration: 120, clips: originalClips },
      mode: 'local',
      clips: originalClips,
      notice: '',
    }),
    exportVideo: async ({ plan }) => {
      exportedPlan = plan;
      return [path.join(shortsDir, 'short-1.mp4')];
    },
  });
  try {
    const upload = await api('/api/upload?name=source.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, url: '' }),
    });
    const { planId } = await analyzed.json();
    const editedClips = [
      { ...originalClips[1], start: 22, end: 32 },
      { ...originalClips[0], start: 2, end: 12 },
    ];
    const response = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, clips: editedClips, clipIndexes: [0, 1], requestId: 'edited-clips' }),
    });
    assert.equal(response.status, 200);
    assert.equal(exportedPlan.clips[0].start, 22);
    assert.equal(exportedPlan.clips[1].start, 2);
    exportedPlan = null;
    const invalid = await api('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, approve: true, clips: [{ start: 0, end: 999 }], requestId: 'invalid-edited-clips' }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(exportedPlan, null);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
