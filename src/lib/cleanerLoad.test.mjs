// node --test src/lib/cleanerLoad.test.mjs. A cleaner holding overdue jobs never reads as free (walk W7-27).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { cleanerLoad } = await import('./cleanerLoad.ts');

test('the day\'s open jobs, then the ones still open from earlier days', () => {
  assert.equal(cleanerLoad(0, 2, 'today'), '0 open today · 2 overdue');
  assert.equal(cleanerLoad(1, 0, 'today'), '1 open today');
  assert.equal(cleanerLoad(3, undefined, 'on 27 Dec'), '3 open on 27 Dec');
});
