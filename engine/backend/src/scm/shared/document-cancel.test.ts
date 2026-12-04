/* The rules behind cancelling a Sales Order / Purchase Order / Delivery Order.
 * Each takes a reason and NOTHING else (owner 2026-09-09:「PO cancelled 不需要审批，只需要 remark 原因取消」)
 * — so every rule below that counts signatures has to say ZERO for it, and no
 * key may sign one. These are the pure rules the routes and the guard read; the
 * routes suite proves they are wired, this one proves what they say. */
import { describe, expect, it } from 'vitest';
import {
  CANCEL_APPROVE_KEY,
  approvalRefusal,
  asksToCancel,
  cancelDocNoun,
  cancelNeedsApproval,
  cancelRequestRefusal,
  executionRefusal,
  holdsAnyApproveKey,
  isOpenCancelStatus,
  isReasonOnly,
  levelsFor,
  pendingLevel,
  readReason,
  rejectRefusal,
  signaturesGiven,
  statusAfterApproval,
  withdrawRefusal,
  type Signer,
} from './document-cancel';

const signer = (userId: number, perms: string[]): Signer => ({
  userId,
  holds: (p) => perms.includes('*') || perms.includes(p),
});

const req = (over: Partial<{ doc_type: string; status: string; requested_by: number | null; l1_by: number | null }> = {}) => ({
  doc_type: 'SO',
  status: 'REQUESTED',
  requested_by: 1,
  l1_by: null,
  ...over,
});

describe('the reason', () => {
  it('is mandatory and at least a few words', () => {
    expect(readReason(undefined)).toMatchObject({ ok: false, refusal: { error: 'reason_required' } });
    expect(readReason('   ')).toMatchObject({ ok: false });
    expect(readReason('abc')).toMatchObject({ ok: false, refusal: { error: 'reason_required' } });
  });
  it('is flattened and bounded', () => {
    expect(readReason('  customer   changed\n\nmind  ')).toEqual({ ok: true, reason: 'customer changed mind' });
    expect(readReason('x'.repeat(1001))).toMatchObject({ ok: false, refusal: { error: 'reason_too_long' } });
  });
});

describe('the ladder', () => {
  it('waits for level 1, then level 2, then nothing', () => {
    expect(pendingLevel('REQUESTED')).toBe(1);
    expect(pendingLevel('L1_APPROVED')).toBe(2);
    expect(pendingLevel('APPROVED')).toBeNull();
    expect(pendingLevel('EXECUTED')).toBeNull();
    expect(pendingLevel('REJECTED')).toBeNull();
  });
  it('the Sales Order signs nothing: it is reason-only', () => {
    expect(levelsFor('SO')).toBe(0);
    expect(isReasonOnly('SO')).toBe(true);
    expect(CANCEL_APPROVE_KEY.SO).toEqual({});
    expect(approvalRefusal(req({ doc_type: 'SO' }), signer(2, ['*', 'scm.so_cancel.approve_l1']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
    expect(holdsAnyApproveKey('SO', signer(1, ['*']))).toBe(false);
    expect(cancelNeedsApproval('SO', 'CONFIRMED')).toBe(false);
    expect(executionRefusal('SO', null)).toBeNull();
    expect(cancelRequestRefusal('SO', 'CONFIRMED')).toMatchObject({ error: 'no_approval_needed', message: expect.stringContaining('sales order') });
  });
  it('the Purchase Order signs nothing: it is reason-only', () => {
    expect(levelsFor('PO')).toBe(0);
    expect(isReasonOnly('PO')).toBe(true);
    expect(CANCEL_APPROVE_KEY.PO[1]).toBeUndefined();
    expect(CANCEL_APPROVE_KEY.PO[2]).toBeUndefined();
    expect(approvalRefusal(req({ doc_type: 'PO' }), signer(2, ['*']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
    expect(holdsAnyApproveKey('PO', signer(1, ['*']))).toBe(false);
  });
  /* Owner 2026-09-14:「DO cancel need pop out window for reason」— a reason, and
     no approver, exactly the Purchase Order's shape. */
  it('the Delivery Order signs nothing either: it is reason-only', () => {
    expect(levelsFor('DO')).toBe(0);
    expect(isReasonOnly('DO')).toBe(true);
    expect(CANCEL_APPROVE_KEY.DO).toEqual({});
    expect(approvalRefusal(req({ doc_type: 'DO' }), signer(2, ['*']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
    expect(holdsAnyApproveKey('DO', signer(1, ['*']))).toBe(false);
    expect(cancelNeedsApproval('DO', 'LOADED')).toBe(false);
    expect(executionRefusal('DO', null)).toBeNull();
    expect(cancelRequestRefusal('DO', 'LOADED')).toMatchObject({ error: 'no_approval_needed', message: expect.stringContaining('delivery order') });
    expect(cancelDocNoun('DO')).toBe('delivery order');
    expect(cancelDocNoun('XX')).toBe('document');
  });
  it('counts no signatures on any document', () => {
    for (const docType of ['SO', 'PO', 'DO'] as const) {
      for (const status of ['REQUESTED', 'L1_APPROVED', 'APPROVED', 'EXECUTED']) {
        expect(signaturesGiven(docType, status)).toBe(status === 'L1_APPROVED' ? 1 : 0);
      }
    }
  });
  it('knows which requests are still open', () => {
    expect(isOpenCancelStatus('REQUESTED')).toBe(true);
    expect(isOpenCancelStatus('L1_APPROVED')).toBe(true);
    expect(isOpenCancelStatus('APPROVED')).toBe(true);
    expect(isOpenCancelStatus('EXECUTED')).toBe(false);
    expect(isOpenCancelStatus('REJECTED')).toBe(false);
    expect(isOpenCancelStatus(null)).toBe(false);
  });
});

describe('approving, rejecting and withdrawing', () => {
  it('no one can approve or reject a request on a document that signs nothing, wildcard or not', () => {
    for (const docType of ['SO', 'PO', 'DO']) {
      expect(approvalRefusal(req({ doc_type: docType }), signer(2, ['*']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
      expect(approvalRefusal(req({ doc_type: docType, status: 'L1_APPROVED', l1_by: 2 }), signer(3, ['*']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
      expect(rejectRefusal(req({ doc_type: docType }), signer(2, ['*']))).toMatchObject({ error: 'reject_forbidden', httpStatus: 403 });
    }
  });
  it('never lets the requester sign their own request, wildcard or not', () => {
    expect(approvalRefusal(req({ requested_by: 9 }), signer(9, ['*']))).toMatchObject({ refusal: { error: 'self_approval', httpStatus: 403 } });
  });
  it('refuses when nothing is pending', () => {
    expect(approvalRefusal(req({ status: 'APPROVED' }), signer(2, ['*']))).toMatchObject({ refusal: { error: 'not_pending', httpStatus: 409 } });
    expect(rejectRefusal(req({ status: 'APPROVED' }), signer(2, ['*']))).toMatchObject({ error: 'not_pending', httpStatus: 409 });
  });
  it('the requester may withdraw a leftover open request; nobody else', () => {
    expect(withdrawRefusal(req({ requested_by: 1 }), signer(1, []))).toBeNull();
    expect(withdrawRefusal(req({ status: 'APPROVED', requested_by: 1 }), signer(1, []))).toBeNull();
    expect(withdrawRefusal(req(), signer(7, []))).toMatchObject({ error: 'withdraw_forbidden', httpStatus: 403 });
    expect(withdrawRefusal(req({ status: 'EXECUTED', requested_by: 1 }), signer(1, []))).toMatchObject({ error: 'not_open', httpStatus: 409 });
  });
  it('holdsAnyApproveKey knows the document', () => {
    expect(holdsAnyApproveKey('SO', signer(1, ['scm.so_cancel.approve_l2']))).toBe(false);
    expect(holdsAnyApproveKey('XX', signer(1, ['*']))).toBe(false);
  });
});

describe('what counts as a cancel on a status route', () => {
  /* Both status handlers normalise with String(body.status).trim().toUpperCase().
     The guard must agree, or a spelling the handler accepts walks past the
     guard (docs/bugs/0893-a-sales-order-cancel-with-a-space-after-cancelled-skipped-bo.md). */
  it('reads the status exactly the way the handlers do', () => {
    for (const s of ['CANCELLED', 'cancelled', ' Cancelled ', 'CANCELLED\n', ['CANCELLED'], [' cancelled ']]) {
      expect(asksToCancel(s)).toBe(true);
    }
    for (const s of ['CANCEL', 'CANCELLED_X', 'LOADED', '', null, undefined, 42, {}, ['CANCELLED', 'LOADED']]) {
      expect(asksToCancel(s)).toBe(false);
    }
  });
});

describe('what may be asked about, and what may run', () => {
  it('no document needs approval at any status', () => {
    for (const docType of ['SO', 'PO', 'DO'] as const) {
      for (const status of ['DRAFT', 'draft', 'CONFIRMED', 'SUBMITTED', null]) {
        expect(cancelNeedsApproval(docType, status)).toBe(false);
      }
    }
  });
  it('refuses a request on any document at every status - there is none to raise', () => {
    for (const docType of ['SO', 'PO', 'DO'] as const) {
      for (const st of ['SUBMITTED', 'CONFIRMED', 'DRAFT', 'RECEIVED', 'CANCELLED', null]) {
        expect(cancelRequestRefusal(docType, st)).toMatchObject({ error: 'no_approval_needed' });
      }
    }
  });
  it('the cancel never waits for a request', () => {
    for (const docType of ['SO', 'PO', 'DO'] as const) {
      expect(executionRefusal(docType, null)).toBeNull();
      expect(executionRefusal(docType, { status: 'REQUESTED' })).toBeNull();
    }
  });
});
