// The Self-check card's "not drafted" rows name the receipt, the document and the customer, and say why in plain words
// with what to do (finance, 22 Dec 2026: the card named only record ids).
import { describe, expect, test } from 'vitest';
import { notDraftedRow } from './accounting-receipts';

const m = { source: 'SOPAY' as const, paymentId: 'p-1', orNumber: '2990-DraftOR-2611-014', docNo: 'TC-SO-2611-022', customerName: 'MS LIMA', amountSen: 300_000, paidAt: '2026-11-20' };

describe('a receipt the run could not draft', () => {
  test('a customer with no account: the receipt, its order and customer, and what to set', () => {
    const r = notDraftedRow(m, 'Customer 845d0887 has no account (for example 301-0000, 302-0000 or 303-0000). Set it on the customer, then post again.');
    expect(r).toMatchObject({ orNumber: '2990-DraftOR-2611-014', docNo: 'TC-SO-2611-022', customerName: 'MS LIMA', amountSen: 300_000, kind: 'no_account' });
    expect(r.reason).toContain('Give the order a customer under 301-0000');
    expect(r.reason).not.toContain('845d0887');
  });
  test('nothing to draft says nothing is to be done', () => {
    expect(notDraftedRow(m, 'skipped_no_draft')).toMatchObject({ kind: 'nothing_to_draft', reason: expect.stringContaining('Nothing to do') });
  });
  test('anything else is passed on as it came', () => {
    expect(notDraftedRow({ ...m, source: 'SIPAY' }, 'The ledger settings could not be read.')).toMatchObject({ kind: 'other', reason: 'The ledger settings could not be read.' });
  });
});
