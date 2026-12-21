import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('les prompts IA demandent des métadonnées en français', async () => {
  const metadata = await fs.readFile(new URL('../lib/metadata.js', import.meta.url), 'utf8');
  const highlights = await fs.readFile(new URL('../lib/highlights.js', import.meta.url), 'utf8');
  assert.match(metadata, /titre, la description et les hashtags en français/);
  assert.match(highlights, /titres et les raisons en français/);
});
