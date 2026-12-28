// An iPhone before iOS 16.4 cannot read a look-behind in a pattern and then opens nothing at all, so screen code has none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('..', import.meta.url));
// src/lib/mcp is read by the server only.
const files = readdirSync(SRC, { recursive: true }).map(f => String(f).replaceAll('\\', '/'))
  .filter(f => /\.(ts|tsx)$/.test(f) && !f.startsWith('lib/mcp/'));
const SERVER_ONLY = new Set(['lib/automation/progress.ts']);

test('no screen source carries a look-behind pattern', () => {
  assert.ok(files.length > 200, `only ${files.length} files were read`);
  assert.deepEqual(files.filter(f => !SERVER_ONLY.has(f) && /\(\?<[=!]/.test(readFileSync(SRC + f, 'utf8'))), []);
});
