/* An earlier instalment billed again after its invoice was cancelled, with a later one still live, comes to what the screen
   previews, and the schedule still adds up to the contract. A contract AutoCount had taken no income of is billed here from
   its first instalment. Each instalment also says how much of it came from the approved variation orders. */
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

describe('money paid past an invoice (owner, 29 Dec 2026)', () => {
  const insts = [1000, 5000, 3500, 500].map((pctBp, i) => ({ id: `i${i + 1}`, seq: i + 1, label: `Payment ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'manual' }));
  /** The first `amounts.length` instalments of RM 10,000 in 10/50/35/5, invoiced and paid as given. `took`: the part of each
      paid with credit; `used`, `waits` and `missing`: of the customer's credit, as the query reads it. */
  const viewOf = (paid: number[], o: { waiting?: number[]; order?: number; firstStatus?: string; took?: number[]; used?: number; waits?: number; missing?: number } = {}) => {
    const amounts = [1_000_00, 5_000_00, 3_500_00, 500_00];
    const bills = paid.map((rm, i) => ({
      instalment_id: `i${i + 1}`, seq: i + 1, kind: 'INVOICE' as const, amount_sen: amounts[i]!, invoice_date: '2026-12-02', invoice_number: `INV-${i + 1}`, sales_invoice_id: `s${i + 1}`,
      note_number: null, credit_note_id: null, paid_sen: rm * 100, waiting_sen: (o.waiting?.[i] ?? 0) * 100, si_total_sen: amounts[i]!, si_status: i === 0 ? o.firstStatus ?? 'SENT' : 'SENT', cn_status: null,
      ...(rm * 100 > amounts[i]! || o.took?.[i] ? { credit_taken_sen: (o.took?.[i] ?? 0) * 100, credit_used_sen: (o.used ?? 0) * 100, credit_waits_sen: (o.waits ?? 0) * 100, credit_missing_sen: (o.missing ?? 0) * 100 } : {}),
    }));
    return assembleView('TC-SO-2612-008', 'RENO_IN_PROGRESS', 10_000_00, 10_000_00, insts, bills, 0, [], 0, (o.order ?? 0) * 100);
  };
  const received = (...a: Parameters<typeof viewOf>) => viewOf(...a).receivedSen / 100;

  it('counts once before the next invoice takes it and once after', () => {
    expect(received([6_000])).toBe(6_000);
    expect(received([6_000, 5_000], { took: [0, 5_000], used: 5_000 })).toBe(6_000);
    /* Paid further ahead: RM 2,000 of it is spent, the rest still waits as credit. */
    expect(received([8_000, 5_000, 2_000], { took: [0, 5_000, 2_000], used: 7_000 })).toBe(8_000);
  });

  it('has left this contract when it paid another one, or was given back', () => {
    expect(received([6_000], { used: 5_000 })).toBe(1_000);
  });

  it('is not received while finance has not confirmed it, though an invoice took its credit', () => {
    expect(received([6_000, 5_000], { waiting: [6_000], took: [0, 5_000], used: 5_000 })).toBe(0);
    expect(received([6_000, 5_000], { waiting: [6_000], took: [0, 5_000], used: 5_000, order: 6_000 })).toBe(6_000);
    expect(received([6_000, 5_000], { waiting: [3_000], took: [0, 5_000], used: 5_000 })).toBe(3_000);
  });

  it('a credit from elsewhere is money of its own: a cancelled invoice left it, not one paid past its amount', () => {
    expect(received([1_000, 5_000], { took: [0, 5_000], used: 0 })).toBe(6_000);
    expect(received([1_000, 5_000], { took: [0, 5_000], used: 0, firstStatus: 'CANCELLED' })).toBe(5_000);
  });

  it('credit no confirmed money stands behind waits, on the last invoices that took credit', () => {
    /* RM 6,000 on the first one paid the second. The third was cancelled with RM 3,500 finance had not confirmed, and billed again. */
    const v = viewOf([6_000, 5_000, 3_500], { took: [0, 5_000, 3_500], used: 8_500, waits: 3_500 });
    expect([v.receivedSen, v.waitingSen]).toEqual([6_000_00, 3_500_00]);
    expect(v.instalments.map((i) => i.bill?.paidSen)).toEqual([6_000_00, 5_000_00, 0, undefined]);
    /* Not billed again yet: nothing took it. */
    const before = viewOf([6_000, 5_000], { took: [0, 5_000], used: 5_000, waits: 3_500 });
    expect([before.receivedSen, before.waitingSen]).toEqual([6_000_00, 0]);
    /* A payment deleted after its credit was taken. */
    expect(received([0, 5_000], { took: [0, 5_000], used: 5_000, missing: 5_000 })).toBe(0);
    /* Never more than was taken. */
    expect(received([1_000, 5_000], { took: [0, 5_000], used: 9_000, waits: 9_000 })).toBe(1_000);
  });
});

describe('what each instalment owes to the variation orders', () => {
  const insts = [1500, 5000, 3000, 500].map((pctBp, i) => ({ id: `i${i + 1}`, seq: i + 1, label: `Payment ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'manual' }));
  const billOf = (seq: number, amountSen: number, billedAt: string, siStatus = 'SENT') => ({
    instalment_id: `i${seq}`, seq, kind: 'INVOICE' as const, amount_sen: amountSen, billed_at: billedAt, invoice_date: billedAt.slice(0, 10), invoice_number: `INV-${seq}`,
    sales_invoice_id: `s${seq}`, note_number: null, credit_note_id: null, paid_sen: 0, waiting_sen: 0, si_status: siStatus, cn_status: null,
  });
  const vo = { voNo: 'VO-A', netSen: 10_000_00, approvedAt: Date.parse('2026-12-10T04:00:00Z') };
  const viewOf = (bills: Array<ReturnType<typeof billOf>>, vos = [vo], revised = 110_000_00, billedBefore = 0, goLiveContract: number | null = null, credited = 0) =>
    assembleView('TC-SO-2612-007', 'RENO_IN_PROGRESS', 100_000_00, revised, insts, bills, credited, [], billedBefore, 0, 0, 0, 0, false, false, vos, goLiveContract);
  const early = [billOf(1, 15_000_00, '2026-12-01T02:00:00Z'), billOf(2, 50_000_00, '2026-12-05T02:00:00Z')];

  it('instalments billed before the VO have none of it; the next one is bigger by exactly its share', () => {
    const v = viewOf(early);
    const without = viewOf(early, [], 100_000_00);
    expect(v.instalments.map((i) => i.voShareSen)).toEqual([0, 0, 9_500_00, 500_00]);
    expect(v.instalments.map((i, k) => i.amountSen - without.instalments[k]!.amountSen)).toEqual([0, 0, 9_500_00, 500_00]);
    expect(v.instalments.map((i) => i.voNos)).toEqual([[], [], ['VO-A'], ['VO-A']]);
  });

  it('a cancelled invoice billed nothing, so its instalment is due again with the VO in it', () => {
    const v = viewOf([early[0]!, billOf(2, 50_000_00, '2026-12-05T02:00:00Z', 'CANCELLED')]);
    expect(v.instalments.map((i) => i.voShareSen)).toEqual([0, 6_500_00, 3_000_00, 500_00]);
  });

  it('says nothing with no VO, and nothing on a contract AutoCount billed whose go-live sum is not known', () => {
    expect(viewOf([], [], 100_000_00).instalments.every((i) => i.voShareSen === 0 && i.voNos.length === 0)).toBe(true);
    expect(viewOf([], [vo], 110_000_00, 20_000_00).instalments.every((i) => i.voShareSen === 0)).toBe(true);
  });

  /* Owner, 29 Dec 2026: a contract from before go-live got a VO after its first two instalments were invoiced; its third
     read far more than its percentage with no word why. */
  describe('on a contract AutoCount billed', () => {
    const older = { voNo: 'VO-OLD', netSen: 5_000_00, approvedAt: Date.parse('2026-10-02T04:00:00Z') };

    it('names the VOs since go-live, on the instalments they are in; one AutoCount billed has none of them', () => {
      /* AutoCount had billed the 1st instalment and part of the 2nd; the 2nd was invoiced here before the VO. */
      const v = viewOf([billOf(2, 45_000_00, '2026-12-05T02:00:00Z')], [vo], 110_000_00, 20_000_00, 100_000_00);
      expect(v.instalments.map((i) => i.billedBeforeGoLive)).toEqual([true, false, false, false]);
      expect(v.instalments.map((i) => i.voShareSen)).toEqual([0, 0, 9_500_00, 500_00]);
      expect(v.instalments.map((i) => i.voNos)).toEqual([[], [], ['VO-A'], ['VO-A']]);
      const without = viewOf([billOf(2, 45_000_00, '2026-12-05T02:00:00Z')], [], 100_000_00, 20_000_00, 100_000_00);
      expect(v.instalments.map((i, k) => i.amountSen - without.instalments[k]!.amountSen)).toEqual([0, 0, 9_500_00, 500_00]);
    });

    it('leaves out the VOs already in the go-live sum, and says nothing when no run of the newest ones fits', () => {
      const early2 = [billOf(1, 15_750_00, '2026-12-01T02:00:00Z')];
      expect(viewOf(early2, [older, vo], 115_000_00, 1_000_00, 105_000_00).instalments.map((i) => i.voNos)).toEqual([[], ['VO-A'], ['VO-A'], ['VO-A']]);
      expect(viewOf(early2, [older, vo], 105_000_00, 1_000_00, 105_000_00).instalments.every((i) => i.voNos.length === 0)).toBe(true);
      expect(viewOf(early2, [older, vo], 112_000_00, 1_000_00, 105_000_00).instalments.every((i) => i.voShareSen === 0)).toBe(true);
    });

    it('a credit note that lowered the contract is not the VOs', () => {
      expect(viewOf([], [vo], 107_000_00, 1_000_00, 100_000_00, 3_000_00).instalments.map((i) => i.voNos)).toEqual([['VO-A'], ['VO-A'], ['VO-A'], ['VO-A']]);
    });
  });
});
