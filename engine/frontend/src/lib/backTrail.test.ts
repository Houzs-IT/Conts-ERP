import { describe, expect, test } from 'vitest';
import { backFrom, backTo, isPassThrough, recordVisit } from './backTrail';

const walk = (pages: string[]) => pages.reduce<string[]>((t, p) => recordVisit(t, p), []);

describe('Back goes to where the page was opened from', () => {
  test('a new voucher saved: Back from it returns to the list it was started from, not to the blank form', () => {
    const t = walk(['/scm/payment-vouchers?status=DRAFT', '/scm/payment-vouchers/new?type=ap', '/scm/payment-vouchers/pv-9']);
    expect(backFrom(t, '/scm/payment-vouchers/pv-9')?.to).toBe('/scm/payment-vouchers?status=DRAFT');
  });
  test('opened from the supplier ledger: Back returns to the ledger, through an edit on the way', () => {
    const t = walk(['/scm/supplier-ledger?s=400-T001', '/scm/payment-vouchers/pv-1', '/scm/payment-vouchers/pv-1?edit=1', '/scm/payment-vouchers/pv-1']);
    expect(backFrom(t, '/scm/payment-vouchers/pv-1')).toEqual({ to: '/scm/supplier-ledger?s=400-T001', trail: ['/scm/supplier-ledger?s=400-T001'] });
  });
  test('a list keeps its latest filter; nothing behind a page means no answer (its own list is used)', () => {
    const t = walk(['/scm/ap-invoices', '/scm/ap-invoices?kind=ap', '/scm/ap-invoices/x']);
    expect(t).toEqual(['/scm/ap-invoices?kind=ap', '/scm/ap-invoices/x']);
    expect(backFrom(['/scm/ap-invoices/x'], '/scm/ap-invoices/x')).toBeNull();
  });
  test('the forms passed through', () => {
    expect(isPassThrough('/scm/payment-vouchers/new?type=ap')).toBe(true);
    expect(isPassThrough('/scm/payment-vouchers/scan')).toBe(true);
    expect(isPassThrough('/scm/payment-vouchers/pv-1?print=1')).toBe(true);
    expect(isPassThrough('/scm/payment-vouchers/new/from-request')).toBe(true);
    expect(isPassThrough('/scm/payment-vouchers?status=DRAFT')).toBe(false);
  });
});

describe('finance: Back opens the page\'s own list (finance, 10 Dec 2026)', () => {
  test('a voucher opened from the AP invoices list or a ledger: Back goes to the voucher list, not there', () => {
    expect(backTo(walk(['/scm/ap-invoices', '/scm/payment-vouchers/pv-1']), '/scm/payment-vouchers/pv-1')).toBeNull();
    expect(backTo(walk(['/scm/party-ledger?s=400-T001', '/scm/payment-vouchers/pv-1']), '/scm/payment-vouchers/pv-1')).toBeNull();
  });
  test('opened from its own list: the list\'s filter is kept', () => {
    const t = walk(['/scm/payment-vouchers?status=DRAFT', '/scm/payment-vouchers/new?type=ap', '/scm/payment-vouchers/pv-9']);
    expect(backTo(t, '/scm/payment-vouchers/pv-9')?.to).toBe('/scm/payment-vouchers?status=DRAFT');
  });
  test('a voucher opened by its id that then shows its number: Back keeps the list\'s search (finance, 21 Dec 2026)', () => {
    let t = walk(['/scm/payment-vouchers', '/scm/payment-vouchers?q=LIM+WEI', '/scm/payment-vouchers/f2755862-8e38-479b-ad03-2703cc17d215']);
    t = recordVisit(t, '/scm/payment-vouchers/TC-Draft-2612-328', true);
    expect(t).toEqual(['/scm/payment-vouchers?q=LIM+WEI', '/scm/payment-vouchers/TC-Draft-2612-328']);
    expect(backTo(t, '/scm/payment-vouchers/TC-Draft-2612-328')?.to).toBe('/scm/payment-vouchers?q=LIM+WEI');
  });
  test('an AP invoice opened from a voucher goes back to the voucher', () => {
    const t = walk(['/scm/payment-vouchers', '/scm/payment-vouchers/pv-1', '/scm/ap-invoices?open=ap-7']);
    expect(backTo(t, '/scm/ap-invoices?open=ap-7')?.to).toBe('/scm/payment-vouchers/pv-1');
  });
  test('a voucher or journal entry opened from the bank reconciliation goes back to it (finance, 22 Dec 2026)', () => {
    const bank = '/scm/bank-recon?account=310-0010&month=2026-11';
    let t = recordVisit(walk([bank]), '/scm/payment-vouchers/TC-HPV-2611-183');
    expect(backTo(t, '/scm/payment-vouchers/TC-HPV-2611-183')?.to).toBe(bank);
    const entry = '/scm/accounting?tab=je&from=2026-11-10&to=2026-11-10&entry=JE-2611-0322';
    t = recordVisit([bank], entry);
    expect(backTo(t, entry)?.to).toBe(bank);
    expect(backTo([bank, '/scm/accounting?tab=je'], '/scm/accounting?tab=je')).toBeNull();
  });
  test('an AP invoice opened from a payment request stays on the AP invoices list', () => {
    const t = walk(['/scm/payment-requests', '/scm/payment-requests/r/pr-3', '/scm/ap-invoices?open=ap-7']);
    expect(backTo(t, '/scm/ap-invoices?open=ap-7')).toBeNull();
  });
  test('outside finance, Back still goes to where the page was opened from', () => {
    const t = walk(['/scm/sales-orders/so-1', '/scm/purchase-orders/po-2']);
    expect(backTo(t, '/scm/purchase-orders/po-2')?.to).toBe('/scm/sales-orders/so-1');
  });
});
