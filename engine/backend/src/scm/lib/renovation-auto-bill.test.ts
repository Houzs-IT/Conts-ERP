/* What the system invoices by itself, and on which date (owner, 29 Dec 2026). The stages come from the real billing view. */
import { describe, expect, it } from 'vitest';
import { assembleView } from './renovation-billing';
import { dateOfStage, dayPaidInFull, paidStages, rowsOfPlan, stageInvoiceDate } from './renovation-auto-bill';

const insts = [1000, 5000, 3500, 500].map((pctBp, i) => ({ id: `i${i + 1}`, seq: i + 1, label: `Payment ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'manual' }));
const bill = (seq: number, amountSen: number, o: { paid?: number; status?: string } = {}) => ({
  instalment_id: `i${seq}`, seq, kind: 'INVOICE' as const, amount_sen: amountSen, invoice_date: '2026-12-01', invoice_number: `INV-${seq}`,
  sales_invoice_id: `s${seq}`, note_number: null, credit_note_id: null, paid_sen: o.paid ?? 0, waiting_sen: 0, si_status: o.status ?? 'SENT', cn_status: null,
});
/** RM 100,000 in 10/50/35/5; `received` is confirmed money on the order. */
const view = (received: number, bills: Array<ReturnType<typeof bill>> = [], o: { revised?: number; status?: string; waiting?: number; before?: number; paidBefore?: number } = {}) =>
  assembleView('TC-SO-2612-900', o.status ?? 'RENO_IN_PROGRESS', 100_000_00, o.revised ?? 100_000_00, insts, bills, 0, [], o.before ?? 0, received, o.waiting ?? 0, o.paidBefore ?? 0);
const seqs = (v: ReturnType<typeof view>) => paidStages(v).ready.map((s) => [s.seq, s.amountSen]);

describe('which instalments are paid in full', () => {
  it('the next one once its money is confirmed, and every one after it that is covered too', () => {
    expect(seqs(view(10_000_00))).toEqual([[1, 10_000_00]]);
    expect(seqs(view(60_000_00))).toEqual([[1, 10_000_00], [2, 50_000_00]]);
    expect(seqs(view(60_000_00, [bill(1, 10_000_00)]))).toEqual([[2, 50_000_00]]);
    expect(seqs(view(100_000_00, [bill(1, 10_000_00), bill(2, 50_000_00)]))).toEqual([[3, 35_000_00], [4, 5_000_00]]);
  });

  it('not one that is part paid, and not on money finance has not confirmed', () => {
    expect(seqs(view(9_000_00))).toEqual([]);
    expect(seqs(view(59_000_00, [bill(1, 10_000_00)]))).toEqual([]);
    expect(seqs(view(0, [], { waiting: 10_000_00 }))).toEqual([]);
  });

  it('short by under RM 1 is paid; RM 1 short is not, and small shorts do not add up past it', () => {
    expect(seqs(view(9_999_01))).toEqual([[1, 10_000_00]]);
    expect(seqs(view(9_999_00))).toEqual([]);
    expect(seqs(view(59_999_01, [bill(1, 10_000_00)]))).toEqual([[2, 50_000_00]]);
    expect(seqs(view(59_998_80, [bill(1, 10_000_00)]))).toEqual([]);
  });

  it('counts what the invoices themselves were paid', () => {
    expect(seqs(view(50_000_00, [bill(1, 10_000_00, { paid: 10_000_00 })]))).toEqual([[2, 50_000_00]]);
  });

  it('what AutoCount billed and collected before go-live is behind the next one', () => {
    /* AutoCount billed the first two and was paid RM 55,000 of the RM 60,000. */
    const o = { before: 60_000_00, paidBefore: 55_000_00 };
    expect(seqs(view(35_000_00, [], o))).toEqual([]);
    expect(seqs(view(40_000_00, [], o))).toEqual([[3, 35_000_00]]);
  });

  it('nothing on a contract that is closed or cancelled', () => {
    expect(seqs(view(60_000_00, [], { status: 'CLOSED' }))).toEqual([]);
    expect(seqs(view(60_000_00, [], { status: 'CANCELLED' }))).toEqual([]);
  });

  it('an instalment that comes to nothing is closed only on the way to one that is paid', () => {
    /* RM 60,000 is billed of a contract that is now RM 62,000: the third comes to nothing, the fourth to RM 2,000. */
    const lowered = (received: number) => view(received, [bill(1, 10_000_00), bill(2, 50_000_00)], { revised: 62_000_00 });
    expect(lowered(0).instalments.map((i) => i.amountSen)).toEqual([10_000_00, 50_000_00, 0, 2_000_00]);
    expect(seqs(lowered(60_000_00))).toEqual([]);
    expect(seqs(lowered(62_000_00))).toEqual([[3, 0], [4, 2_000_00]]);
  });
});

describe('what is left to a person', () => {
  it('an instalment whose invoice was cancelled: named, and nothing after it is billed', () => {
    const plan = paidStages(view(60_000_00, [bill(1, 10_000_00, { status: 'CANCELLED' })]));
    expect(plan.ready).toEqual([]);
    expect(plan.needsPerson).toMatchObject({ why: 'cancelled', cancelledDocNo: 'INV-1', stage: { seq: 1, amountSen: 10_000_00 } });
  });

  it('a cancelled one that is not paid is just not paid', () => {
    expect(paidStages(view(0, [bill(1, 10_000_00, { status: 'CANCELLED' })]))).toEqual({ ready: [], needsPerson: null });
  });

  it('a contract billed past its sum needs a credit note', () => {
    const plan = paidStages(view(60_000_00, [bill(1, 10_000_00), bill(2, 50_000_00)], { revised: 50_000_00 }));
    expect(plan.ready).toEqual([]);
    expect(plan.needsPerson).toMatchObject({ why: 'credit_note', stage: { seq: 3 } });
    expect(plan.needsPerson!.stage.amountSen).toBeLessThan(0);
  });
});

describe('the day it was paid in full', () => {
  const day = (d: string, rm: number) => ({ day: d, amountSen: rm * 100 });

  it('is the day the last part came, whatever order the payments are read in', () => {
    expect(dayPaidInFull(10_000_00, 0, [day('2026-12-20', 4_000), day('2026-12-05', 6_000)])).toBe('2026-12-20');
    expect(dayPaidInFull(6_000_00, 0, [day('2026-12-20', 4_000), day('2026-12-05', 6_000)])).toBe('2026-12-05');
  });

  it('is not the day of money that was taken back', () => {
    expect(dayPaidInFull(10_000_00, 0, [day('2026-12-05', 10_000), day('2026-12-08', -4_000), day('2026-12-15', 4_000)])).toBe('2026-12-15');
    /* Taken back and paid again on one day: never short at the end of a day. */
    expect(dayPaidInFull(10_000_00, 0, [day('2026-12-05', 10_000), day('2026-12-08', -4_000), day('2026-12-08', 4_000)])).toBe('2026-12-05');
  });

  it('is before all of them when AutoCount had the money', () => {
    expect(dayPaidInFull(10_000_00, 10_000_00, [day('2026-12-05', 500)])).toBeNull();
  });

  it('is the invoice date, never before what the invoice bills and never after today', () => {
    expect(stageInvoiceDate('2026-12-05', '2026-12-01', '2026-12-29')).toBe('2026-12-05');
    expect(stageInvoiceDate('2026-12-05', '2026-12-11', '2026-12-29')).toBe('2026-12-11');
    expect(stageInvoiceDate(null, '2026-11-17', '2026-12-29')).toBe('2026-11-17');
    expect(stageInvoiceDate('2027-01-03', '2026-12-01', '2026-12-29')).toBe('2026-12-29');
    expect(stageInvoiceDate(null, null, '2026-12-29')).toBe('2026-12-29');
  });

  it('counts what was paid before the dated payments first', () => {
    const dates = { days: [day('2026-12-05', 5_000), day('2026-12-20', 35_000)], notBefore: '2026-11-17' };
    /* RM 55,000 of AutoCount's: the RM 60,000 it billed is reached on the 5th, the next RM 35,000 on the 20th. */
    expect(dateOfStage({ needSen: 60_000_00 }, 95_000_00, dates, '2026-12-29')).toBe('2026-12-05');
    expect(dateOfStage({ needSen: 95_000_00 }, 95_000_00, dates, '2026-12-29')).toBe('2026-12-20');
  });
});

describe('the list of paid instalments with no invoice', () => {
  const base = { soDocNo: 'TC-SO-2612-900', projectName: 'Unit A', dates: { days: [{ day: '2026-12-20', amountSen: 60_000_00 }], notBefore: '2026-12-01' }, today: '2026-12-29' };
  const gate = { held: false, heldBy: null, heldAt: null, hasAdvanceAccount: true, notPosted: null as string | null };
  const why = (over: Partial<typeof gate>, v = view(60_000_00)) => rowsOfPlan({ ...base, gate: { ...gate, ...over }, view: v }).map((r) => [r.seq, r.why, r.invoiceDate]);

  it('says each one, its date and why it waits', () => {
    expect(why({})).toEqual([[1, 'ready', '2026-12-20'], [2, 'ready', '2026-12-20']]);
    expect(why({ held: true })).toEqual([[1, 'held', '2026-12-20'], [2, 'held', '2026-12-20']]);
    expect(why({ hasAdvanceAccount: false }).map((r) => r[1])).toEqual(['no_account', 'no_account']);
    expect(why({}, view(60_000_00, [bill(1, 10_000_00, { status: 'CANCELLED' })])).map((r) => r[1])).toEqual(['cancelled']);
  });

  it('names the invoice in the way: the one not in the books, or the one cancelled', () => {
    const docs = (over: Partial<typeof gate>, v: ReturnType<typeof view>) => rowsOfPlan({ ...base, gate: { ...gate, ...over }, view: v }).map((r) => [r.why, r.docNo]);
    expect(docs({ notPosted: 'INV-1' }, view(60_000_00, [bill(1, 10_000_00)]))).toEqual([['not_posted', 'INV-1']]);
    expect(docs({}, view(60_000_00, [bill(1, 10_000_00, { status: 'CANCELLED' })]))).toEqual([['cancelled', 'INV-1']]);
    expect(docs({}, view(10_000_00))).toEqual([['ready', null]]);
  });

  it('leaves out an instalment that comes to nothing', () => {
    const v = view(62_000_00, [bill(1, 10_000_00), bill(2, 50_000_00)], { revised: 62_000_00 });
    expect(why({}, v).map((r) => r[0])).toEqual([4]);
  });
});
