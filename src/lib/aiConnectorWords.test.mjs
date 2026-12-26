// node --test src/lib/aiConnectorWords.test.mjs. The AI Connector page in plain words (card W-F, 26 Dec 2026): the walk
// found "Every action is in the lookups list" (the page calls that list Recent lookups) and a tool named "List read
// endpoints" in it (W8-30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('the action switches name the list the page shows', () => {
  const src = read('src/pages/AiActionSwitches.tsx');
  assert.doesNotMatch(src, /lookups list/);
  assert.match(src, /listed under Recent lookups/);
  assert.match(read('src/pages/AiConnectorPage.tsx'), /title="Recent lookups"/);
});

test('every tool title Recent lookups can show reads as words, not as an API term', () => {
  const titles = [...read('functions/_lib/mcpServer.ts').matchAll(/\btitle: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(titles.length >= 8, `read ${titles.length} titles`);
  for (const t of titles) assert.doesNotMatch(t, /endpoint|_/i, t);
});
