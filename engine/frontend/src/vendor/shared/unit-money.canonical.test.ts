import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

/* The forms say where a line will be kept, and the server keeps it there: one rule, so one file. */
test('unit-money.ts is the same file as backend/src/scm/shared/unit-money.ts', () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
  const there = read('../backend/src/scm/shared/unit-money.ts');
  expect(there.length).toBeGreaterThan(500);
  expect(there).toBe(read('src/vendor/shared/unit-money.ts'));
});
