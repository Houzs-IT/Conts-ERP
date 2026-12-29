import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

test('material-formula.ts is the same file as backend/src/scm/shared/material-formula.ts', () => {
  const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');
  const backendSource = readSource('../backend/src/scm/shared/material-formula.ts');
  expect(backendSource.length).toBeGreaterThan(500);
  expect(backendSource).toBe(readSource('src/vendor/shared/material-formula.ts'));
});
