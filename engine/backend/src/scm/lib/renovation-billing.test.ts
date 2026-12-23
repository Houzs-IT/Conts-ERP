/* An earlier instalment billed again after its invoice was cancelled, with a later one still live, comes to what the screen
   previews, and the schedule still adds up to the contract. A contract AutoCount had taken no income of is billed here from
   its first instalment. */
import { describe, expect, it } from 'vitest';
import { assembleView, billedBeforeInstalment, type BillingInstalment } from './renovation-billing';
import { instalmentPreview, nextInstalmentAmount } from '../shared/renovation-money';

const schedule = [{ seq: 1, pctBp: 3000 }, { seq: 2, pctBp: 4000 }, { seq: 3, pctBp: 3000 }];
const row = (seq: number, billedSen: number | null) => ({ seq, bill: billedSen === null ? null : { amountSen: billedSen } }) as unknown as BillingInstalment;

describe('billedBeforeInstalment', () => {
  it('leaves out later bills: #1 cancelled with #2 billed bills 30k, as the preview says', () => {
    const view = { billedSen: 40_000_00, instalments: [row(1, null), row(2, 40_000_00), row(3, null)] };
    const before = billedBeforeInstalment(view, 1);
    expect(before).toBe(0);
    const n = nextInstalmentAmount({ instalments: schedule, seq: 1, revisedContractSen: 100_000_00, billedSen: before });
    expect(n.amountSen).toBe(30_000_00);
    const preview = instalmentPreview(schedule, 100_000_00, new Map([[2, 40_000_00]]));
    expect(preview.find((p) => p.seq === 1)?.amountSen).toBe(n.amountSen);
    expect(preview.reduce((s, p) => s + p.amountSen, 0)).toBe(100_000_00);
  });
  it('keeps earlier bills, credits and all', () => {
    const view = { billedSen: 25_000_00, instalments: [row(1, 30_000_00), row(2, null), row(3, null)] };
    expect(billedBeforeInstalment(view, 2)).toBe(25_000_00);
  });
});

describe('a contract AutoCount booked before go-live and had taken no income of yet', () => {
  const insts = [3000, 3000, 3500, 500].map((pctBp, i) => ({ id: `i${i + 1}`, seq: i + 1, label: `Payment ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'manual' }));
  /** RM 20,000, RM 4,000 paid here; `paidBefore` was paid in AutoCount. */
  const view = (billedBefore: number, paidBefore: number, bills: Parameters<typeof assembleView>[5] = []) =>
    assembleView('TC-SO-2608-900', 'RENO_CONFIRMED', null, 20_000_00, insts, bills, 0, [], billedBefore, 4_000_00, 0, paidBefore, 0, false, true);

  it('has every instalment to bill, from the first', () => {
    const v = view(0, 5_000_00);
    expect([v.billedSen, v.billedBeforeGoLiveSen, v.nextSeq]).toEqual([0, 0, 1]);
    expect(v.instalments.map((i) => [i.amountSen, i.billedBeforeGoLive])).toEqual([[6_000_00, false], [6_000_00, false], [7_000_00, false], [1_000_00, false]]);
  });
  it('keeps what the customer paid in AutoCount, never past the contract', () => {
    expect([view(0, 5_000_00).paidBeforeGoLiveSen, view(0, 5_000_00).receivedSen]).toEqual([5_000_00, 9_000_00]);
    expect(view(0, 25_000_00).paidBeforeGoLiveSen).toBe(20_000_00);
  });
  it('goes on to the next once the first is billed', () => {
    const v = view(0, 5_000_00, [{
      instalment_id: 'i1', seq: 1, kind: 'INVOICE', amount_sen: 6_000_00, invoice_date: '2026-12-21', invoice_number: 'TC-SI-2612-900',
      sales_invoice_id: 'si-1', note_number: null, credit_note_id: null, paid_sen: 0, si_status: 'SENT', cn_status: null,
    }]);
    expect([v.billedSen, v.nextSeq, v.instalments[1]!.amountSen]).toEqual([6_000_00, 2, 6_000_00]);
  });
  it('one it had taken all of has none left', () => {
    const v = view(20_000_00, 20_000_00);
    expect([v.nextSeq, v.instalments.every((i) => i.billedBeforeGoLive)]).toEqual([null, true]);
  });
});
