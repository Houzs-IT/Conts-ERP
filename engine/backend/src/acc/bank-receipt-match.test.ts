import { describe, expect, test } from 'vitest';
import { bankTextNames, obviousReceiptFor, receiptCandidatesFor, receiptWindow, type WaitingReceipt } from './bank-receipt-match';
import { draftsWhileWaiting } from './payments';

const r = (id: number, over: Partial<WaitingReceipt> = {}): WaitingReceipt => ({
  id, orNumber: `TC-DraftOR-2612-${String(id).padStart(3, '0')}`, docNo: 'SO-2612-031', customerName: 'TAN SIEW LING',
  amountSen: 300_000, paidAt: '2026-12-18', method: 'transfer', ...over,
});

describe('a waiting receipt and the bank line of its money (finance, 21 Dec 2026)', () => {
  test('same amount, bank names the customer, only one fits: confirmed on its own', () => {
    const line = { bookedOn: '2026-12-19', amountSen: 300_000, text: 'TAN SIEW LING Fund Transfer' };
    expect(obviousReceiptFor(line, [r(1)])?.id).toBe(1);
  });
  test('the order number in the bank words names it too', () => {
    expect(bankTextNames('IBG CREDIT SO2612031', r(1, { customerName: 'SOMEONE ELSE' }))).toBe(true);
    expect(bankTextNames('IBG CREDIT', r(1, { customerName: 'SOMEONE ELSE' }))).toBe(false);
  });
  test('two receipts of the amount in the week: offered to choose, never confirmed on its own', () => {
    const line = { bookedOn: '2026-12-20', amountSen: 100_000, text: 'IBG CREDIT 2012XXXX' };
    const two = [r(2, { amountSen: 100_000, customerName: 'AHMAD FAIZAL', docNo: 'SO-2612-044' }), r(3, { amountSen: 100_000, customerName: 'LEE KAH WAI', docNo: 'SO-2612-047' })];
    expect(receiptCandidatesFor(line, two).map((c) => c.id)).toEqual([2, 3]);
    expect(obviousReceiptFor(line, two)).toBeNull();
  });
  test('one fits but the bank names nobody: offered, not confirmed', () => {
    const line = { bookedOn: '2026-12-19', amountSen: 300_000, text: 'IBG CREDIT' };
    expect(receiptCandidatesFor(line, [r(1)])).toHaveLength(1);
    expect(obviousReceiptFor(line, [r(1)])).toBeNull();
  });
  test('the amount must agree to the sen, within a week, and money out is never a receipt', () => {
    expect(receiptCandidatesFor({ bookedOn: '2026-12-19', amountSen: 300_050, text: 'TAN SIEW LING' }, [r(1)])).toEqual([]);
    expect(receiptCandidatesFor({ bookedOn: '2026-12-30', amountSen: 300_000, text: 'TAN SIEW LING' }, [r(1)])).toEqual([]);
    expect(receiptCandidatesFor({ bookedOn: '2026-12-19', amountSen: -300_000, text: 'TAN SIEW LING' }, [r(1)])).toEqual([]);
  });
  test('a receipt one line has taken is not offered to the next', () => {
    const line = { bookedOn: '2026-12-19', amountSen: 300_000, text: 'TAN SIEW LING' };
    expect(obviousReceiptFor(line, [r(1)], new Set([1]))).toBeNull();
  });
  test('named first, then the closest day', () => {
    const line = { bookedOn: '2026-12-19', amountSen: 300_000, text: 'LEE KAH WAI' };
    const out = receiptCandidatesFor(line, [r(1, { paidAt: '2026-12-19' }), r(2, { customerName: 'LEE KAH WAI', docNo: null, paidAt: '2026-12-14' })]);
    expect(out.map((c) => [c.id, c.named])).toEqual([[2, true], [1, false]]);
  });
  test('the receipts asked for: a week either side of the lines', () => {
    expect(receiptWindow(['2026-12-19', '2026-12-02'])).toEqual({ from: '2026-11-25', to: '2026-12-26' });
    expect(receiptWindow([])).toBeNull();
  });
  test('card money and a credit applied are not drafted or offered', () => {
    expect(draftsWhileWaiting('transfer', 100)).toBe(true);
    expect(draftsWhileWaiting('cash', 100)).toBe(true);
    expect(draftsWhileWaiting('merchant', 100)).toBe(false);
    expect(draftsWhileWaiting('installment', 100)).toBe(false);
    expect(draftsWhileWaiting('credit', 100)).toBe(false);
    expect(draftsWhileWaiting('transfer', 0)).toBe(false);
  });
});
