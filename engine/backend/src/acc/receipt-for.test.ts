import { describe, expect, it } from 'vitest';
import { assembleView } from '../scm/lib/renovation-billing';
import { instalmentOfInvoice, instalmentsOfPayment, instalmentText } from './receipt-for';

/* chew, 30 Nov 2026: an OR's description says which payment, and what percentage, the money is. */
const insts = [1, 2, 3, 4].map((seq) => ({ id: `i${seq}`, seq, label: ['1ST PAYMENT', '2ND PAYMENT', '3RD PAYMENT', '4TH PAYMENT'][seq - 1]!, pctBp: [1500, 5000, 3000, 500][seq - 1]!, description: '', stageCode: null, trigger: 'manual' }));
const pay = (id: string, amountSen: number, paidAt: string) => ({ id, amountSen, paidAt, createdAt: `${paidAt}T00:00:00Z` });

describe('the instalment an official receipt is for', () => {
  it('ASTRUM R-16-22: AutoCount paid RM 19,474.05 before; the RM 1,024.95 of 14 Nov finishes the 3rd; the RM 74.95 past it is an advance', () => {
    const view = assembleView('TC-SO-2611-044', 'RENO_CONFIRMED', null, 2_149_900, insts, [], 0, [], 0, 102_495, 0, 1_947_405, 0, true);
    const parts = instalmentsOfPayment(view, [pay('P1', 102_495, '2026-11-14')], 'P1');
    expect(instalmentText(parts)).toBe('3RD PAYMENT (30%) · RM74.95 advance paid');
  });
  it('finance, 9 Dec 2026: SKYLINE EMBASSY C-35-03, AutoCount invoiced RM 4,098.50 of the 1st; paid 22,418.50 before; the RM 10,347.00 is the 3rd only', () => {
    const view = assembleView('TC-SO-2610-022', 'RENO_CONFIRMED', 3_349_000, 3_449_000, insts, [], 0, [], 409_850, 0, 0, 2_241_850, 0, true);
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 1_034_700, '2026-12-08')], 'P'))).toBe('3RD PAYMENT (30%)');
  });
  it('finance, 9 Dec 2026: SKYLINE EMBASSY C-39-08, AutoCount invoiced RM 1,575.00 of the 2nd; the RM 10,047.00 is the 3rd, no advance', () => {
    const view = assembleView('TC-SO-2610-012', 'RENO_CONFIRMED', 3_499_000, 3_349_000, insts, [], 0, [], 659_850, 0, 0, 2_176_850, 0, true);
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 1_004_700, '2026-12-08')], 'P'))).toBe('3RD PAYMENT (30%)');
  });
  it('payments fill the instalments in date order: the second one is the 2nd payment', () => {
    const view = assembleView('TC-SO-1', 'RENO_CONFIRMED', null, 100_000, insts, [], 0, [], 0, 65_000, 0, 0, 0, false);
    const payments = [pay('B', 50_000, '2026-11-20'), pay('A', 15_000, '2026-11-10')];
    expect(instalmentText(instalmentsOfPayment(view, payments, 'A'))).toBe('1ST PAYMENT (15%)');
    expect(instalmentText(instalmentsOfPayment(view, payments, 'B'))).toBe('2ND PAYMENT (50%)');
  });
  it("an invoice's money is the instalment it billed; nothing found is no text", () => {
    const view = assembleView('TC-SO-1', 'RENO_CONFIRMED', null, 100_000, insts, [{
      instalment_id: 'i2', seq: 2, kind: 'INVOICE', amount_sen: 50_000, invoice_date: '2026-11-07', invoice_number: 'TC-SI-2611-009',
      sales_invoice_id: 'si-9', note_number: null, credit_note_id: null, paid_sen: 50_000, si_status: 'PAID', cn_status: null,
    }], 0, [], 0, 0, 0, 0, 0, false);
    expect(instalmentText(instalmentOfInvoice(view, 'si-9'))).toBe('2ND PAYMENT (50%)');
    expect(instalmentText(instalmentOfInvoice(view, 'other'))).toBeNull();
  });
  it('a standard order: its AutoCount collection fills first (ASTRUM R-33A-12, 1,980 then 9,900 on 10/50/35/5)', () => {
    const plan = insts.map((i) => ({ ...i, pctBp: [1000, 5000, 3500, 500][i.seq - 1]! }));
    const view = assembleView('TC-SO-2611-059', 'CONFIRMED', null, 1_980_000, plan, [], 0, [], 0, 990_000, 0, 0, 0, false);
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 990_000, '2026-11-30')], 'P', 198_000))).toBe('2ND PAYMENT (50%)');
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 990_000, '2026-11-30')], 'P'))).toBe('1ST PAYMENT (10%) · RM7,920.00 advance paid');
  });
  it('chew, 4 Dec 2026: an overpaid 1st and 2nd payment names the 3rd only as an advance; exact money names no advance', () => {
    const plan = insts.slice(0, 3).map((i) => ({ ...i, pctBp: [6500, 3000, 500][i.seq - 1]! }));
    const view = assembleView('TC-SO-2611-037', 'RENO_CONFIRMED', null, 3_324_000, plan, [], 0, [], 0, 3_376_853, 0, 0, 0, false);
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 3_210_600, '2026-11-20')], 'P'))).toBe('1ST PAYMENT (65%) & 2ND PAYMENT (30%) · RM528.00 advance paid');
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 3_157_800, '2026-11-20')], 'P'))).toBe('1ST PAYMENT (65%) & 2ND PAYMENT (30%)');
    expect(instalmentText(instalmentsOfPayment(view, [pay('P', 100_000, '2026-11-20')], 'P'))).toBe('1ST PAYMENT (65%)');
  });
});
