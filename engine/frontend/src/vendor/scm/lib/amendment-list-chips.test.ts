import { describe, expect, test } from 'vitest';
import { AMENDMENT_LIST_CHIPS, amendmentBucketOf, amendmentBucketLabel } from './status-pill';

describe('AMENDMENT_LIST_CHIPS', () => {
  test('offers Rejected beside Requested and Approved', () => {
    expect([...AMENDMENT_LIST_CHIPS]).toEqual(['all', 'REQUESTED', 'APPROVED', 'REJECTED']);
    expect(amendmentBucketLabel('REJECTED')).toBe('Rejected');
  });

  test('each chip is a bucket some status actually lands in', () => {
    const statuses = ['REQUESTED', 'SUPPLIER_PENDING', 'SO_APPROVED', 'PO_APPROVED', 'SENT', 'APPROVED', 'REJECTED'];
    const reachable = new Set(statuses.map((s) => amendmentBucketOf(s)));
    for (const chip of AMENDMENT_LIST_CHIPS) {
      if (chip !== 'all') expect(reachable.has(chip)).toBe(true);
    }
  });

  test('a withdrawn request sits on status REJECTED, so the Rejected chip finds it too', () => {
    expect(amendmentBucketOf('REJECTED')).toBe('REJECTED');
    expect(amendmentBucketOf('rejected')).toBe('REJECTED');
  });
});
