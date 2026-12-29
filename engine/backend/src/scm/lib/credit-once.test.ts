/* A customer's credit counted once (owner, 29 Dec 2026). Pinned with the owner's own example: RM 10,500 paid on an invoice
   of RM 10,000, RM 500 of it taken by the next one, is RM 10,500 received. And: credit nobody has spent stays where it was
   paid; paid back, it is gone; an invoice cancelled and billed again counts once; money of another contract counts where it
   landed; what finance has not confirmed, or a payment deleted since, is no money received. Every name and figure is made up. */
import { describe, expect, it } from 'vitest';
import { creditCountedTwice, creditNotMoney } from './credit-once';
import { fakeSb, type Row } from './fake-postgrest';

const CO = 1;
const RM = (n: number) => Math.round(n * 100);
const invoice = (id: string, total: number, over: Row = {}): Row => ({ id, company_id: CO, so_doc_no: 'SO-1', debtor_code: '301-T001', status: 'SENT', total_sen: RM(total), ...over });
const paid = (id: string, on: string, day: string, amount: number, method = 'transfer'): Row => ({ id, company_id: CO, sales_invoice_id: on, paid_at: `2026-12-${day}`, amount_sen: RM(amount), method });
const credit = (source_type: string, day: string, amount: number, over: Row = {}): Row => ({ id: `${source_type}-${day}`, company_id: CO, debtor_code: '301-T001', entry_date: `2026-12-${day}`, amount_sen: RM(amount), source_type, ...over });
const formal = (id: string): Row => ({ id: `or-${id}`, company_id: CO, payment_source: 'SIPAY', payment_id: id, status: 'FORMAL' });

/** What comes off each contract, and the day it does. The caller's rows: every invoice of these contracts, the payments on its live ones. */
async function off(w: { invoices: Row[]; pays: Row[]; credits?: Row[]; receipts?: Row[]; of?: string[] }, o: Parameters<typeof creditCountedTwice>[3] = {}) {
  const sb = fakeSb({ sales_invoices: w.invoices, sales_invoice_payments: w.pays, customer_credits: w.credits ?? [], acc_official_receipts: w.receipts ?? [], journal_entries: [] });
  const invoices = w.invoices.filter((i) => (w.of ?? ['SO-1']).includes(i.so_doc_no));
  const live = new Set(invoices.filter((i) => i.status !== 'CANCELLED').map((i) => i.id));
  const r = await creditCountedTwice(sb, CO, { invoices, pays: w.pays.filter((p) => live.has(p.sales_invoice_id)), keyOf: (i) => i.so_doc_no }, o);
  if (r.error) throw new Error(r.error.message);
  return r.data.map((d) => [d.key, d.paid_at.slice(8), d.amount_sen / 100]);
}

/** RM 10,500 on an invoice of RM 10,000 on the 5th; the second one, of the 10th, takes the RM 500. */
const EXAMPLE = {
  invoices: [invoice('i1', 10_000), invoice('i2', 10_000)],
  pays: [paid('p1', 'i1', '05', 10_500), paid('c1', 'i2', '10', 500, 'credit')],
  credits: [credit('OVERPAY', '05', 500), credit('APPLIED_TO_SI', '10', -500)],
};

describe('a customer’s credit counts once', () => {
  it('what was paid past an invoice comes off on the day the next one takes it', async () => {
    expect(await off(EXAMPLE)).toEqual([['SO-1', '10', -500]]);
  });

  it('credit nobody has spent is still the customer’s money, received', async () => {
    expect(await off({ invoices: [invoice('i1', 10_000)], pays: [paid('p1', 'i1', '05', 10_500)], credits: [credit('OVERPAY', '05', 500)] })).toEqual([]);
  });

  it('nothing is read while no invoice was paid past its amount or with credit', async () => {
    const sb = { from: () => { throw new Error('read'); } };
    const rows = { invoices: [invoice('i1', 10_000), invoice('i2', 10_000, { debtor_code: null })], pays: [paid('p1', 'i1', '05', 10_000), paid('p2', 'i2', '05', 10_500)], keyOf: () => 'x' };
    expect(await creditCountedTwice(sb, CO, rows)).toEqual({ data: [], error: null });
  });

  it('paid back to the customer, it comes off; the voucher cancelled, it counts again', async () => {
    const w = { invoices: [invoice('i1', 10_000)], pays: [paid('p1', 'i1', '05', 10_500)], credits: [credit('OVERPAY', '05', 500), credit('CUSTOMER_REFUND', '12', -500)] };
    expect(await off(w)).toEqual([['SO-1', '12', -500]]);
    expect(await off({ ...w, credits: [...w.credits, credit('CUSTOMER_REFUND_REVERSAL', '14', 500)] })).toEqual([['SO-1', '12', -500], ['SO-1', '14', 500]]);
  });

  it('an invoice cancelled and billed again: its money counts on the new one, and nothing comes off', async () => {
    const w = {
      invoices: [invoice('i1', 10_000, { status: 'CANCELLED' }), invoice('i2', 10_000)],
      pays: [paid('p1', 'i1', '05', 10_000), paid('c1', 'i2', '08', 10_000, 'credit')],
      credits: [credit('SI_CANCEL_REFUND', '08', 10_000), credit('APPLIED_TO_SI', '08', -10_000)],
    };
    expect(await off(w)).toEqual([]);
    /* RM 500 more on the new one, spent on a third: only that comes off. */
    expect(await off({
      invoices: [...w.invoices, invoice('i3', 5_000)], pays: [...w.pays, paid('p2', 'i2', '09', 500), paid('c2', 'i3', '10', 500, 'credit')],
      credits: [...w.credits, credit('OVERPAY', '09', 500), credit('APPLIED_TO_SI', '10', -500)],
    })).toEqual([['SO-1', '10', -500]]);
  });

  it('spent on another contract of the customer, it counts there', async () => {
    const w = { ...EXAMPLE, invoices: [invoice('i1', 10_000), invoice('i2', 10_000, { so_doc_no: 'SO-2' })], of: ['SO-1', 'SO-2'] };
    expect(await off(w)).toEqual([['SO-1', '10', -500]]);
  });

  it('another customer’s credit has nothing to do with it', async () => {
    const theirs = { debtor_code: '301-T002' };
    const w = {
      invoices: [invoice('i1', 10_000), invoice('x1', 1_000, { so_doc_no: 'SO-9', ...theirs }), invoice('x2', 1_000, { so_doc_no: 'SO-9', ...theirs })],
      pays: [paid('p1', 'i1', '05', 10_500), paid('q1', 'x1', '05', 1_300), paid('d1', 'x2', '06', 200, 'credit')],
      credits: [credit('OVERPAY', '05', 500), credit('OVERPAY', '05', 300, { id: 'x', ...theirs }), credit('APPLIED_TO_SI', '06', -200, theirs), credit('CUSTOMER_REFUND', '08', -100, theirs)],
    };
    expect(await off(w)).toEqual([]);
    /* Read together, each customer's own is counted. */
    expect(await off({ ...w, of: ['SO-1', 'SO-9'] })).toEqual([['SO-9', '06', -200], ['SO-9', '08', -100]]);
  });

  it('confirmed money only: credit from a cancelled invoice waits with the payment it came from', async () => {
    const w = {
      invoices: [invoice('i1', 10_000, { status: 'CANCELLED' }), invoice('i2', 10_000)],
      pays: [paid('p1', 'i1', '05', 10_000), paid('c1', 'i2', '08', 10_000, 'credit')],
      credits: [credit('SI_CANCEL_REFUND', '08', 10_000), credit('APPLIED_TO_SI', '08', -10_000)],
    };
    expect(await off(w, { confirmedOnly: true })).toEqual([['SO-1', '08', -10_000]]);
    expect(await off({ ...w, receipts: [formal('p1')] }, { confirmedOnly: true })).toEqual([]);
  });

  it('confirmed money only: what waits on another contract, past its invoice, waits here too', async () => {
    const w = { ...EXAMPLE, invoices: [invoice('i1', 10_000, { so_doc_no: 'SO-2' }), invoice('i2', 10_000)] };
    expect(await off(w, { confirmedOnly: true })).toEqual([['SO-1', '10', -500]]);
    expect(await off({ ...w, receipts: [formal('p1')] }, { confirmedOnly: true })).toEqual([]);
    /* Not past its invoice, it gave no credit: what this contract took is from an order cancelled. */
    expect(await off({ ...w, pays: [paid('p1', 'i1', '05', 900), EXAMPLE.pays[1]!], credits: [credit('SO_CANCEL_REFUND', '05', 500), EXAMPLE.credits[1]!] }, { confirmedOnly: true })).toEqual([]);
  });

  it('confirmed money only: credit another contract took does not come off this one, past what this one gave', async () => {
    const other = { so_doc_no: 'SO-2' };
    const w = {
      invoices: [invoice('i1', 10_000), invoice('j1', 3_000, { ...other, status: 'CANCELLED' }), invoice('j2', 3_000, other)],
      pays: [paid('p1', 'i1', '05', 10_500), paid('q1', 'j1', '05', 3_000), paid('c1', 'j2', '08', 3_000, 'credit')],
      credits: [credit('OVERPAY', '05', 500), credit('SI_CANCEL_REFUND', '08', 3_000), credit('APPLIED_TO_SI', '08', -3_000)],
      receipts: [formal('p1')],
    };
    expect(await off(w, { confirmedOnly: true })).toEqual([['SO-1', '08', -500]]);
  });

  it('a payment deleted after its credit was spent: the credit is no money received', async () => {
    const w = { ...EXAMPLE, pays: [paid('p2', 'i1', '05', 10_000), paid('c1', 'i2', '10', 500, 'credit')], credits: [...EXAMPLE.credits, credit('OVERPAY', '11', -500)] };
    expect(await off(w)).toEqual([['SO-1', '11', -500]]);
  });

  it('a read that fails is an error, not “nothing counted twice”', async () => {
    const sb = fakeSb({ sales_invoices: EXAMPLE.invoices, sales_invoice_payments: EXAMPLE.pays, customer_credits: [] }, { customer_credits: ['source_type'] });
    const r = await creditCountedTwice(sb, CO, { invoices: EXAMPLE.invoices, pays: EXAMPLE.pays, keyOf: (i) => i.so_doc_no });
    expect([r.data, typeof r.error?.message]).toEqual([[], 'string']);
  });
});

describe('the rule', () => {
  it('credit spent is taken to be the contract’s own first, then what finance has not confirmed; a deleted payment always comes off', () => {
    expect(creditNotMoney({ paidPastSen: 500, usedSen: 200, waitsSen: 900, missingSen: 0 })).toEqual({ spentSen: 200, unbackedSen: 0 });
    expect(creditNotMoney({ paidPastSen: 500, usedSen: 1_200, waitsSen: 600, missingSen: 40 })).toEqual({ spentSen: 500, unbackedSen: 640 });
    expect(creditNotMoney({ paidPastSen: 0, usedSen: 0, waitsSen: 600, missingSen: 0 })).toEqual({ spentSen: 0, unbackedSen: 0 });
  });
});
