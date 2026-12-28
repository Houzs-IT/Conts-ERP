import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveAloneLabel } from './dialogWords.ts';

test('a question about cancelling never offers a second Cancel', () => {
  assert.equal(leaveAloneLabel('Cancel this booking?'), 'Go back');
  assert.equal(leaveAloneLabel('  cancel the invitation?'), 'Go back');
});

test('other questions keep Cancel', () => {
  assert.equal(leaveAloneLabel('Delete this unit?'), 'Cancel');
  assert.equal(leaveAloneLabel('Cancelled jobs: remove them?'), 'Cancel');
  assert.equal(leaveAloneLabel(undefined), 'Cancel');
});
