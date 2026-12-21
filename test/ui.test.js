import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const html = await fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('interface accessible et operations asynchrones protégées', () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /id="choose-video"[^>]*type="button"/);
  assert.match(html, /AbortController/);
  assert.match(html, /planId/);
  assert.match(html, /approve\.checked = false/);
  assert.match(html, /link\.href = output\.url/);
  assert.doesNotMatch(html, /selectedVideo\s*=\s*data\.path/);
  assert.doesNotMatch(html, /video:\s*selectedVideo/);
  assert.match(html, /showDirectoryPicker/);
  assert.match(html, /removeEntry/);
  assert.doesNotMatch(html, /originalFileHandle/);
  assert.match(html, /metadataGeneration \+= 1/);
  assert.match(html, /id="ai-provider"/);
  assert.match(html, /value="gemini"/);
  assert.match(html, /\/api\/settings\/gemini/);
  assert.match(html, /\/api\/settings\/provider/);
  assert.match(html, /class="advanced-options field-wide"/);
  assert.match(html, /id="shorts-library" class="library-section"/);
  assert.match(html, /id="uploads-library" class="library-section"/);
  assert.match(html, /id="shorts-count"/);
  assert.match(html, /id="uploads-count"/);
  assert.doesNotMatch(html, /Exporter mes propres vidéos YouTube/);
});
