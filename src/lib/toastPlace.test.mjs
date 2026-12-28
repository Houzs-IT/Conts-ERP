// node --test src/lib/toastPlace.test.mjs. A toast never covers an open drawer's header (walk W7-19).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { toastPlace } = await import('./toastPlace.ts');

test('no drawer open: top centre, as before', () => {
  assert.deepEqual(toastPlace(null), { top: 16, left: '50%' });
});

test('a drawer with room beside it: the toast centres in that room, never over the drawer', () => {
  // A 520 px drawer on a 1211 px screen starts at 691.
  const place = toastPlace({ left: 691, headerBottom: 120 });
  assert.equal(place.left, 345.5);
  assert.equal(place.maxWidth, 659);
  assert.equal(place.top, 16);
  // A laptop pane: 1024 wide, the drawer from 404, still room for a 290 px toast beside it.
  assert.deepEqual(toastPlace({ left: 404, headerBottom: 120 }), { top: 16, left: 202, maxWidth: 372 });
});

test('a drawer filling the screen (a phone): the toast sits under its header', () => {
  assert.deepEqual(toastPlace({ left: 0, headerBottom: 131.6 }), { top: 140, left: '50%' });
  assert.deepEqual(toastPlace({ left: 0, headerBottom: null }), { top: 16, left: '50%' });
});
