// The receipts on one claim (CONTS-0139): a second photo is added to the first, and each one can be taken off again.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { addReceipts, removeReceipt } = await import('./claimReceipts.ts');

const photo = name => new File([name], `${name}.jpg`, { type: 'image/jpeg' });

test('a second photo is added to the first; the first stays', () => {
  const { files, refused } = addReceipts([photo('a')], [photo('b')], 20);
  assert.deepEqual(files.map(f => f.name), ['a.jpg', 'b.jpg']);
  assert.equal(refused, false);
});

test('a photo taken off leaves the others, in their order', () => {
  const files = [photo('a'), photo('b'), photo('c')];
  assert.deepEqual(removeReceipt(files, 1).map(f => f.name), ['a.jpg', 'c.jpg']);
  assert.equal(files.length, 3);
});

test('twenty receipts at most: a photo over the cap is refused and not kept', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => photo(`p${i}`));
  const { files, refused } = addReceipts(twenty, [photo('x')], 20);
  assert.equal(files.length, 20);
  assert.equal(files.some(f => f.name === 'x.jpg'), false);
  assert.equal(refused, true);
});
