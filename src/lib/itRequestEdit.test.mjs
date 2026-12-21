// node --test src/lib/itRequestEdit.test.mjs. Which of the person's IT requests they may still edit (src/lib/itRequestEdit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEditRequest } from './itRequestEdit.ts';

test('a request nobody has picked up can be edited', () => {
  assert.equal(canEditRequest('open', null), true);
});

test('a request IT is working on cannot be edited', () => {
  assert.equal(canEditRequest('in_progress', 'Jin Ni'), false);
});

test('a request IT has marked done cannot be edited', () => {
  assert.equal(canEditRequest('resolved', 'Jin Ni'), false);
});

test('a closed or rejected request cannot be edited', () => {
  assert.equal(canEditRequest('closed', null), false);
  assert.equal(canEditRequest('rejected', null), false);
});
