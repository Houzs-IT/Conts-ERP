// node --experimental-strip-types --test src/lib/justGiven.test.mjs. The name shown right after giving a job to someone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shownFor } from './justGiven.ts';

const row = { id: 'zz', name: 'Saved' };
const given = { row, value: 'Picked' };

test('the picked value shows for the same row object', () => {
  assert.equal(shownFor(given, row, row.name), 'Picked');
});

test('a new object for the same id shows what the server says', () => {
  assert.equal(shownFor(given, { ...row }, 'Server'), 'Server');
});

test('another row, or nothing picked, shows the saved value', () => {
  assert.equal(shownFor(given, { id: 'other' }, 'Other'), 'Other');
  assert.equal(shownFor(null, row, 'Saved'), 'Saved');
});

test('everyone taken off shows as empty', () => {
  assert.deepEqual(shownFor({ row, value: [] }, row, ['Saved']), []);
});
