import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeTestServer } from '../test-support/helpers.js';

const clips = [
  { start: 0, end: 10, title: 'Premier', text: 'Premier texte de transcription' },
  { start: 20, end: 30, title: 'Second', text: 'Second texte de transcription' },
];

function analysis() {
  return {
    plan: { duration: 120, mode: 'local', clips },
    mode: 'local',
    clips,
    notice: '',
  };
}

test('l’analyse transmet les options silences et scènes au moteur', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-analyze-options-'));
  const uploadDir = path.join(tempDir, 'uploads');
  let received = null;
  let metadataCalled = false;
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir: path.join(tempDir, 'plans'),
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async (input) => {
      received = input;
      return analysis();
    },
    generateMetadataBatch: async ({ clips }) => {
      metadataCalled = true;
      return { results: clips.map((clip, index) => ({ title: `Titre ${index + 1}`, description: 'Description automatique', hashtags: ['#Test'] })) };
    },
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const response = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, detectSilences: true, detectScenes: true }),
    });
    assert.equal(response.status, 200);
    assert.equal(received.detectSilences, true);
    assert.equal(received.detectScenes, true);
    assert.equal(metadataCalled, true);
    const payload = await response.json();
    assert.equal(payload.clips[0].metadata.title, 'Titre 1');
    assert.equal(payload.clips[1].metadata.description, 'Description automatique');
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
