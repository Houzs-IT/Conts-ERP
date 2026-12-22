// node --test src/lib/fileMarks.test.mjs. A photo as the already-booked check compares it (chew, 21 Dec 2026: one photo
// had been handed in twice, on the phone's Receipts page and from the job).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { fileMarks, lineSens } = await import('./fileMarks.ts');

test('the same photo has the same mark under any name; another photo of the same size does not', async () => {
  const [a, b, c] = await fileMarks([new Blob(['photo-one']), new Blob(['photo-one'], { type: 'image/png' }), new Blob(['photo-two'])]);
  assert.deepEqual(a, b);
  assert.equal(a.size, 9);
  assert.match(a.sha256, /^[0-9a-f]{64}$/);
  assert.equal(c.size, 9);
  assert.notEqual(c.sha256, a.sha256);
});

test('a file that cannot be read is left out, the others are kept', async () => {
  const broken = { size: 3, arrayBuffer: async () => { throw new Error('gone'); } };
  assert.equal((await fileMarks([broken, new Blob(['ok'])])).length, 1);
});

test('what each line comes to, only when there are several; each purchase order once', () => {
  assert.deepEqual(lineSens([{ amountSen: 1290 }]), []);
  assert.deepEqual(lineSens([{ amountSen: 1000 }, { amountSen: 1000 }]), [1000, 1000]);
  assert.deepEqual(lineSens([{ purchaseOrderId: 'a', amountSen: 1365 }, { purchaseOrderId: 'a', amountSen: 1365 }, { purchaseOrderId: 'b', amountSen: 500 }]), [2730, 500]);
  assert.deepEqual(lineSens([{ purchaseOrderId: 'a', amountSen: 1365 }, { purchaseOrderId: 'a', amountSen: 1365 }]), []);
});
