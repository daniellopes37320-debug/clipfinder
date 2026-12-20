import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';

test('serveur local : page, analyse et validation avant export', async () => {
  let exportCalled = false;
  const server = createServer({
    analyze: async () => ({
      plan: { video: '/tmp/source.mp4', clips: [] },
      mode: 'local',
      clips: [],
      notice: '',
    }),
    exportVideo: async () => {
      exportCalled = true;
      return ['short-1.mp4'];
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /ClipFinder local/);
    const analyzed = await fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ', video: '/tmp/source.mp4' }),
    });
    assert.equal(analyzed.status, 200);
    assert.equal((await analyzed.json()).mode, 'local');
    const rejected = await fetch(`${base}/api/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: false }),
    });
    assert.equal(rejected.status, 400);
    assert.equal(exportCalled, false);
    const approved = await fetch(`${base}/api/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: { clips: [] }, video: '/tmp/source.mp4', approve: true }),
    });
    assert.equal(approved.status, 200);
    assert.equal(exportCalled, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
