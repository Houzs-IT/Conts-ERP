// node --test src/lib/itRequestEdit.test.mjs. Which of the person's IT requests they may still edit (src/lib/itRequestEdit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEditRequest, editRequestCall } from './itRequestEdit.ts';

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

test('the edit call goes to the request\'s own route, with the code URL-encoded', () => {
  assert.equal(editRequestCall('CONTS-0137', 'Printer', '').path, '/it-support/tickets/CONTS-0137');
  assert.equal(editRequestCall('A B/1', 'x', '').path, '/it-support/tickets/A%20B%2F1');
});

test('the edit call sends the title and details trimmed, and blank details as an empty string', () => {
  assert.deepEqual(editRequestCall('CONTS-0137', '  Printer jams  ', '  Tray 2  ').body, { title: 'Printer jams', description: 'Tray 2' });
  assert.deepEqual(editRequestCall('CONTS-0137', 'Printer', '   ').body, { title: 'Printer', description: '' });
});
