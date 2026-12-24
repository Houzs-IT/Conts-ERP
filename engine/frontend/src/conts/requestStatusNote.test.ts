import { describe, expect, test } from 'vitest';
import { requestStatusNote } from './claimsQueries';

describe('the line under a request status', () => {
  test('rejected or closed: the reason as it is', () => {
    expect(requestStatusNote({ status: 'REJECTED', reason: 'Wrong amount', decidedBy: 'Chew' })).toBe('Wrong amount');
    expect(requestStatusNote({ status: 'CLOSED', reason: 'Supplier gave a discount', decidedBy: 'Chew' })).toBe('Supplier gave a discount');
  });
  test('sent again after a rejection: rejected before, by whom, and why', () => {
    expect(requestStatusNote({ status: 'SUBMITTED', reason: 'Wrong amount', decidedBy: 'Chew' })).toBe('Rejected before by Chew: Wrong amount');
    expect(requestStatusNote({ status: 'PAID', reason: 'Wrong amount', decidedBy: null })).toBe('Rejected before: Wrong amount');
  });
  test('no reason, no line', () => {
    expect(requestStatusNote({ status: 'SUBMITTED', reason: null, decidedBy: null })).toBeNull();
  });
});
