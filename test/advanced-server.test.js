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

test('la bibliothèque des plans persiste les modifications et exporte des VTT', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-advanced-server-'));
  const uploadDir = path.join(tempDir, 'uploads');
  const plansDir = path.join(tempDir, 'plans');
  const shortsDir = path.join(tempDir, 'shorts');
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir,
    shortsDir,
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async () => analysis(),
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const analyzed = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, url: '' }),
    });
    const { planId } = await analyzed.json();
    const list = await (await api('/api/plans')).json();
    assert.equal(list.plans.length, 1);
    assert.equal(list.plans[0].clipCount, 2);
    const opened = await (await api(`/api/plans/${planId}`)).json();
    assert.equal(opened.plan.id, planId);
    assert.equal(opened.plan.video, undefined);
    const edited = [ { ...clips[1], start: 22, end: 32 }, clips[0] ];
    const updated = await api(`/api/plans/${planId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clips: edited }),
    });
    assert.equal(updated.status, 200);
    const subtitles = await api('/api/subtitles/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planId, clipIndexes: [0], format: 'vtt' }),
    });
    assert.equal(subtitles.status, 200);
    const subtitleData = await subtitles.json();
    assert.equal(subtitleData.files.length, 1);
    assert.match(subtitleData.files[0].content, /^WEBVTT/);
    assert.match(subtitleData.files[0].content, /Second texte de transcription/);
    const removed = await api(`/api/plans/${planId}`, { method: 'DELETE' });
    assert.equal(removed.status, 200);
    assert.equal((await (await api('/api/plans')).json()).plans.length, 0);
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('l’analyse transmet les options silences et sous-titres au moteur', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-analyze-options-'));
  const uploadDir = path.join(tempDir, 'uploads');
  let received = null;
  const { api, close } = await makeTestServer({
    uploadDir,
    plansDir: path.join(tempDir, 'plans'),
    settingsPath: path.join(tempDir, 'settings.json'),
    analyze: async (input) => {
      received = input;
      return analysis();
    },
  });
  try {
    const upload = await api('/api/upload?name=video.mp4', { method: 'POST', body: Buffer.from('fake video') });
    const { uploadId } = await upload.json();
    const response = await api('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, detectSilences: true, detectScenes: true, subtitle: '1\n00:00:00,000 --> 00:00:02,000\nTexte\n', subtitleName: 'source.srt' }),
    });
    assert.equal(response.status, 200);
    assert.equal(received.detectSilences, true);
    assert.equal(received.detectScenes, true);
    assert.match(received.subtitle, /Texte/);
    assert.equal(received.subtitleName, 'source.srt');
  } finally {
    await close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
