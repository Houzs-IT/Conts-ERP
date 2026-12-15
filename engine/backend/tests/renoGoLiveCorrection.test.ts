// A contract seeded at go-live with the wrong amount, corrected to AutoCount's (finance, 8 Dec 2026: KL 48
// TC-SO-2610-053 was seeded at 14,200 while AutoCount booked 11,000 and collected 1,650).
import { describe, expect, test } from 'vitest';
import { goLiveCorrectionPreview, goLiveCorrectionProblems, type GoLiveCorrectionState } from '../src/acc/reno-golive-correction';
import { allocatePaidBeforeGoLive } from '../src/acc/reno-paid-before-golive';

const kl48 = (over: Partial<GoLiveCorrectionState> = {}): GoLiveCorrectionState => ({
  soDocNo: 'TC-SO-2610-053', soKind: 'RENOVATION', status: 'RENO_CONFIRMED', hasContract: true,
  goLiveContractSen: 1_420_000, billedBeforeGoLiveSen: 485_000, autocountReceivedSen: null, originalContractSen: 1_420_000,
  lumpSum: { sectionId: 'sec-1', sen: 1_420_000 },
  pricedLines: [{ id: 'line-1', itemCode: 'RENO-ADJUST', qty: 1, unitPriceSen: 1_420_000, totalSen: 1_420_000 }],
  contractSen: 1_420_000, liveJournals: 0, allocations: 0, ...over,
});
const fix = { soDocNo: 'TC-SO-2610-053', contractSen: 1_100_000, receivedSen: 165_000 };

describe('go-live contract correction', () => {
  test('KL 48 A-17-13A: contract and paid drop by the same 3,200, so it still owes 9,350', () => {
    const p = goLiveCorrectionPreview(kl48(), fix, 485_000);
    expect(p.problems).toEqual([]);
    expect(p.now.contractSen - (p.now.paidSen ?? 0)).toBe(935_000);
    expect(p.after.contractSen - p.after.paidSen).toBe(935_000);
  });

  test('today paid reads 4,850 from the seeded 14,200; after, AutoCount’s 1,650', () => {
    const owed = new Map([['302-M044', 935_000]]);
    const base = { soDocNo: fix.soDocNo, debtorCode: '302-M044', soDate: '2026-10-31' };
    expect(allocatePaidBeforeGoLive([{ ...base, billedBeforeGoLiveSen: 1_420_000 }], owed).get(fix.soDocNo)).toBe(485_000);
    expect(allocatePaidBeforeGoLive([{ ...base, billedBeforeGoLiveSen: 1_100_000, autocountReceivedSen: 165_000 }], owed).get(fix.soDocNo)).toBe(165_000);
    // Even without the collected figure, the corrected seeded amount gives the same answer.
    expect(allocatePaidBeforeGoLive([{ ...base, billedBeforeGoLiveSen: 1_100_000 }], owed).get(fix.soDocNo)).toBe(165_000);
  });

  test('refused once the ERP has posted on it, or a VO changed it', () => {
    expect(goLiveCorrectionProblems(kl48({ liveJournals: 1 }), fix).join(' ')).toMatch(/contract journals/);
    expect(goLiveCorrectionProblems(kl48({ allocations: 2 }), fix).join(' ')).toMatch(/moved revenue/);
    expect(goLiveCorrectionProblems(kl48({ contractSen: 1_300_000 }), fix).join(' ')).toMatch(/a VO already changed it/);
  });

  test('refused when not seeded, not renovation, cancelled, or not one lump-sum package', () => {
    expect(goLiveCorrectionProblems(kl48({ goLiveContractSen: null }), fix).join(' ')).toMatch(/never seeded/);
    expect(goLiveCorrectionProblems(kl48({ soKind: 'STANDARD' }), fix).join(' ')).toMatch(/not a renovation/);
    expect(goLiveCorrectionProblems(kl48({ status: 'CANCELLED' }), fix).join(' ')).toMatch(/cancelled/);
    const two = [{ id: 'a', itemCode: 'X', qty: 1, unitPriceSen: 700_000, totalSen: 700_000 }, { id: 'b', itemCode: 'Y', qty: 1, unitPriceSen: 720_000, totalSen: 720_000 }];
    expect(goLiveCorrectionProblems(kl48({ pricedLines: two }), fix).join(' ')).toMatch(/lump-sum package/);
    expect(goLiveCorrectionProblems(kl48({ pricedLines: [{ id: 'a', itemCode: 'X', qty: 2, unitPriceSen: 710_000, totalSen: 1_420_000 }] }), fix).join(' ')).toMatch(/lump-sum package/);
    expect(goLiveCorrectionProblems(kl48({ lumpSum: null }), fix).join(' ')).toMatch(/lump-sum package/);
    expect(goLiveCorrectionProblems(kl48({ lumpSum: { sectionId: 's', sen: 1_300_000 } }), fix).join(' ')).toMatch(/lump-sum package/);
  });

  test('refused figures: paid above the contract, negative, fractions, already applied', () => {
    expect(goLiveCorrectionProblems(kl48(), { ...fix, receivedSen: 1_200_000 }).join(' ')).toMatch(/more than the contract/);
    expect(goLiveCorrectionProblems(kl48(), { ...fix, receivedSen: -1 }).join(' ')).toMatch(/not negative/);
    expect(goLiveCorrectionProblems(kl48(), { ...fix, contractSen: 0 }).join(' ')).toMatch(/above 0/);
    expect(goLiveCorrectionProblems(kl48({ contractSen: 1_100_000, goLiveContractSen: 1_100_000, autocountReceivedSen: 165_000 }), fix)).toEqual(['TC-SO-2610-053 already holds these figures.']);
  });

  test('B-38-19 (fully paid): 13,000 / 13,000 becomes 10,000 / 10,000', () => {
    const s = kl48({ soDocNo: 'TC-SO-2610-052', goLiveContractSen: 1_300_000, contractSen: 1_300_000, billedBeforeGoLiveSen: 1_300_000,
      pricedLines: [{ id: 'l', itemCode: 'RENO-ADJUST', qty: 1, unitPriceSen: 1_300_000, totalSen: 1_300_000 }], lumpSum: { sectionId: 's', sen: 1_300_000 } });
    expect(goLiveCorrectionProblems(s, { soDocNo: 'TC-SO-2610-052', contractSen: 1_000_000, receivedSen: 1_000_000 })).toEqual([]);
  });
});
