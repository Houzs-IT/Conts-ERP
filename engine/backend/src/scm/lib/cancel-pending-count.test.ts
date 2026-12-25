/* The count runs the approve gate's OWN rule (approvalRefusal). No document
   takes a signature now, so a leftover open row waits for nobody. */

import { describe, expect, it } from 'vitest';
import { countCancelRequestsAwaitingSigner } from './cancel-pending-count';
import type { CancelRequestLike } from '../shared/document-cancel';

const L1 = 'scm.so_cancel.approve_l1';
const L2 = 'scm.so_cancel.approve_l2';

const row = (over: Partial<CancelRequestLike> = {}): CancelRequestLike => ({
  doc_type: 'SO',
  status: 'REQUESTED',
  requested_by: 99,
  l1_by: null,
  ...over,
});

const signer = (userId: number, ...keys: string[]) => ({
  userId,
  holds: (k: string) => keys.includes(k),
});

describe('countCancelRequestsAwaitingSigner', () => {
  it('counts nothing on a Sales Order, which signs nothing now, even for a holder of the old keys', () => {
    expect(countCancelRequestsAwaitingSigner([row()], signer(1, L1, L2))).toBe(0);
    expect(countCancelRequestsAwaitingSigner([row({ status: 'L1_APPROVED', l1_by: 5 })], signer(1, L1, L2))).toBe(0);
  });

  it('counts nothing that is no longer waiting for a signature', () => {
    const closed = ['APPROVED', 'EXECUTED', 'REJECTED', 'WITHDRAWN'].map((status) => row({ status }));
    expect(countCancelRequestsAwaitingSigner(closed, signer(1, L1, L2))).toBe(0);
  });

  it('counts nothing on a document type that signs nothing', () => {
    expect(countCancelRequestsAwaitingSigner([row({ doc_type: 'PO' }), row({ doc_type: 'DO' })], signer(1, L1, L2))).toBe(0);
  });
});
