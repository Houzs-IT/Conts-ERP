
import { describe, it, expect } from 'vitest';
import {
  MAX_CHARGE_SHARE, groupBankMovements, recogniseAcquirer, matchBankMovements, exactCombination,
  type BankRecognitionRule, type PayableBatch, type PayoutAdviceForMatch, namesAgree, obviousEntryFor,
  bankReversalPairs, type ReversalSource, voucherEntryFor, voucherNumbersIn,
  entryCandidatesFor, numbersAgree, withDetail, ENTRY_PAID_LATER_DAYS, olderPaymentsWaiting } from './bank-match';
import type { BankLine } from './bank-parse';

let seq = 0;
const line = (over: Partial<BankLine> = {}): BankLine => ({
  lineNo: (seq += 1),
  bookedOn: '2026-08-09',
  description: 'CR/CARD SALES MN 32410011 DATED 31072026',
  reference: '00113107',
  amountSen: 728448,
  balanceSen: null,
  ...over,
});

const RULES: BankRecognitionRule[] = [
  {
    acquirerCode: 'MBB',
    pattern: 'CARD SALES',
    tradingDatePattern: 'DATED\\s*(\\d{8})',
    merchantPattern: 'M/?N\\s*(\\d+)',
  },
  { acquirerCode: 'PBB', pattern: 'PBB-PBCS' },
  { acquirerCode: 'AEON', pattern: 'AEON CREDIT SERVICE' },
  {
    acquirerCode: 'HLB', pattern: 'CA Credit Advice',
    tradingDatePattern: 'MERCHANT\\s+(\\d{8})',
  },
];

describe('GHL and the split "MERCHAN T" — the rules as 20260908T2100 seeds them', () => {
  const RULES_2990: BankRecognitionRule[] = [
    { acquirerCode: 'PBB', pattern: 'PBB-PBCS' },
    { acquirerCode: 'HLB', pattern: 'CA Credit Advice', tradingDatePattern: 'MERCHAN\\s*T\\s+(\\d{8})', merchantPattern: '(\\d{9,})\\s+MERCHAN' },
    { acquirerCode: 'GHL', pattern: '/GHL/|FOR GHL', merchantPattern: '/GHL/(\\d{6,})' },
  ];

  it('a GHL payout arrives as an interbank GIRO credit naming /GHL/<merchant>', () => {
    const seen = recogniseAcquirer(RULES_2990, {
      description: 'Cr Adv-Interbank GIRO at KLM',
      reference: '161320P226260720 /GHL/6600030486 DMS A3 (FOR GHL)',
    });
    expect(seen).toEqual({ acquirerCode: 'GHL', tradingDate: null, merchantNo: '6600030486' });
  });

  it("Hong Leong's own credit reads the trading day whether the word MERCHANT is whole or split", () => {
    const whole = recogniseAcquirer(RULES_2990, { description: 'CA Credit Advice', reference: '00005992235  MERCHANT 20260617' });
    expect(whole).toEqual({ acquirerCode: 'HLB', tradingDate: '2026-06-17', merchantNo: '00005992235' });
    const split = recogniseAcquirer(RULES_2990, { description: 'CA Credit Advice', reference: '00005992284 MERCHAN T 20260824' });
    expect(split).toEqual({ acquirerCode: 'HLB', tradingDate: '2026-08-24', merchantNo: '00005992284' });
  });

  it("a Public Bank advice on the same statement is still Public Bank's", () => {
    const seen = recogniseAcquirer(RULES_2990, { description: 'Cr Adv-Interbank GIRO at KLM', reference: '2026081200006541 03999061714 PBB-PBCS AC 3' });
    expect(seen?.acquirerCode).toBe('PBB');
  });
});

describe('joining a credit to the charge taken back against it', () => {
  it('makes one payout of a credit and its charge', () => {
    const movements = groupBankMovements([
      line({ amountSen: 87500, reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' }),
      line({ amountSen: -394, reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' }),
    ]);
    expect(movements).toHaveLength(1);
    expect(movements[0]!.amountSen).toBe(87106);
    expect(movements[0]!.chargeSen).toBe(394);
    expect(movements[0]!.lines).toHaveLength(2);
  });

  it('never joins two credits, however much they share', () => {
    const movements = groupBankMovements([
      line({ amountSen: 326246, reference: 'MA458030163361', bookedOn: '2026-08-03', description: 'Book Transfer Third AEON CREDIT SERVICE' }),
      line({ amountSen: 661948, reference: 'MA458030163361', bookedOn: '2026-08-03', description: 'Book Transfer Third AEON CREDIT SERVICE' }),
      line({ amountSen: 1011461, reference: 'MA458030163361', bookedOn: '2026-08-03', description: 'Book Transfer Third AEON CREDIT SERVICE' }),
    ]);
    expect(movements).toHaveLength(3);
    expect(movements.map((m) => m.amountSen)).toEqual([326246, 661948, 1011461]);
    expect(movements.every((m) => m.chargeSen === 0)).toBe(true);
  });

  it('leaves alone credits that only share a generic reference', () => {
    const movements = groupBankMovements([
      line({ amountSen: 370000, reference: 'Fund Transfer', description: 'MBB CT- PERNIAGAAN USAHAJAY*' }),
      line({ amountSen: 400000, reference: 'Fund Transfer', description: 'MBB CT- SOMEBODY ELSE*' }),
    ]);
    expect(movements).toHaveLength(2);
  });

  it('does not join across days, or where there is no reference at all', () => {
    expect(groupBankMovements([
      line({ amountSen: 87500, reference: 'D9020', bookedOn: '2026-08-09' }),
      line({ amountSen: -394, reference: 'D9020', bookedOn: '2026-08-11' }),
    ])).toHaveLength(2);
    expect(groupBankMovements([
      line({ amountSen: 87500, reference: null }),
      line({ amountSen: -394, reference: null }),
    ])).toHaveLength(2);
  });

  it('refuses to call a debit larger than its credit a charge', () => {
    const movements = groupBankMovements([
      line({ amountSen: 10000, reference: 'X1' }),
      line({ amountSen: -50000, reference: 'X1' }),
    ]);
    expect(movements).toHaveLength(2);
  });

  it('keeps the order the statement itself prints', () => {
    const movements = groupBankMovements([
      line({ lineNo: 30, amountSen: 100, reference: 'A' }),
      line({ lineNo: 10, amountSen: 200, reference: 'B' }),
      line({ lineNo: 20, amountSen: 300, reference: 'C' }),
    ]);
    expect(movements.map((m) => m.lines[0]!.lineNo)).toEqual([10, 20, 30]);
  });
});

describe('a gross-and-fee pair with no reference — joined on the acquirer rule', () => {
  const pdf = (over: Partial<BankLine>) => line({
    bookedOn: '2026-09-07', reference: null, description: 'DR/CARD SALES M/N 2649949 D 9', ...over,
  });
  const REPORT: PayableBatch = {
    id: 96, acquirerCode: 'MBB', fileName: '027032649949_DVS04E_1_20260906.CSV',
    periodFrom: '2026-09-06', periodTo: '2026-09-06', payableSen: 402978, outstandingSen: 402978,
  };

  it("joins 2990's real pair into the one payout its report is owed, and decides it", () => {
    const movements = groupBankMovements([pdf({ lineNo: 11, amountSen: 404800 }), pdf({ lineNo: 13, amountSen: -1822 })], RULES);
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ amountSen: 402978, chargeSen: 1822, reference: null });
    expect(movements[0]!.lines.map((l) => l.lineNo)).toEqual([11, 13]);
    const [d] = matchBankMovements({ movements, rules: RULES, batches: [REPORT] });
    expect(d).toMatchObject({ kind: 'PAYOUT', batchId: 96, acquirerCode: 'MBB', merchantNo: '2649949' });
  });

  it('keeps them apart when no rules are given — the reference-only behaviour', () => {
    expect(groupBankMovements([pdf({ amountSen: 404800 }), pdf({ amountSen: -1822 })])).toHaveLength(2);
  });

  it('never joins lines no rule recognises: a transfer in and a transfer out stay two', () => {
    expect(groupBankMovements([
      line({ reference: null, description: 'FUND TRANSFER', amountSen: 300000 }),
      line({ reference: null, description: 'FUND TRANSFER', amountSen: -50000 }),
    ], RULES)).toHaveLength(2);
  });

  it('never joins on a rule that names no merchant', () => {
    expect(groupBankMovements([
      line({ reference: null, description: 'Book Transfer Third AEON CREDIT SERVICE', amountSen: 326246 }),
      line({ reference: null, description: 'Book Transfer Third AEON CREDIT SERVICE', amountSen: -500 }),
    ], RULES)).toHaveLength(2);
  });

  it('never joins two merchants, two days, or two different prints', () => {
    expect(groupBankMovements([pdf({ amountSen: 404800 }), pdf({ amountSen: -1822, description: 'DR/CARD SALES M/N 2649964 D 9' })], RULES)).toHaveLength(2);
    expect(groupBankMovements([pdf({ amountSen: 404800 }), pdf({ amountSen: -1822, bookedOn: '2026-09-08' })], RULES)).toHaveLength(2);
    expect(groupBankMovements([pdf({ amountSen: 404800 }), pdf({ amountSen: -1822, description: 'DR/CARD SALES M/N 2649949 REVERSAL' })], RULES)).toHaveLength(2);
  });

  it('never joins two credits of one merchant on one day, and never a debit bigger than its credit', () => {
    expect(groupBankMovements([pdf({ amountSen: 404800 }), pdf({ amountSen: 100000 }), pdf({ amountSen: -1822 })], RULES)).toHaveLength(3);
    expect(groupBankMovements([pdf({ amountSen: 1000 }), pdf({ amountSen: -5000 })], RULES)).toHaveLength(2);
  });

  it('a line WITH a reference still joins only on its reference', () => {
    const movements = groupBankMovements([
      pdf({ amountSen: 87500, reference: 'D90200808' }),
      pdf({ amountSen: -394, reference: null }),
    ], RULES);
    expect(movements).toHaveLength(2);
  });
});

describe('a shared reference is not a payout and its fee', () => {
  const hlb = (over: Partial<BankLine>) => line({
    bookedOn: '2026-11-05', description: 'Instant Transfer', reference: '2990 HOME SDN. BHD. Transfer', ...over,
  });

  it('keeps a transfer in and a transfer out apart, whole, when no rule calls the credit a payout', () => {
    const movements = groupBankMovements([hlb({ lineNo: 28, amountSen: 4_000_000 }), hlb({ lineNo: 29, amountSen: -3_300_000 })], RULES);
    expect(movements.map((m) => [m.lines[0]!.lineNo, m.amountSen, m.chargeSen])).toEqual([[28, 4_000_000, 0], [29, -3_300_000, 0]]);
  });

  it('keeps a small debit beside a transfer apart too: a shared word is not a shared payout', () => {
    expect(groupBankMovements([
      line({ amountSen: 500_000, reference: 'Fund Transfer', description: 'MBB CT- SOMEBODY*' }),
      line({ amountSen: -10_000, reference: 'Fund Transfer', description: 'MBB CT- SUPPLIER*' }),
    ], RULES)).toHaveLength(2);
  });

  it('never calls more than a tenth of a payout its fee, rules or not', () => {
    expect(groupBankMovements([hlb({ amountSen: 4_000_000 }), hlb({ amountSen: -3_300_000 })])).toHaveLength(2);
    const card = { reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' };
    expect(groupBankMovements([line({ ...card, amountSen: 100_000 }), line({ ...card, amountSen: -20_000 })], RULES)).toHaveLength(2);
    expect(MAX_CHARGE_SHARE).toBe(0.1);
  });

  it('still joins the card payout and its fee the rules recognise', () => {
    const card = { reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' };
    const movements = groupBankMovements([line({ ...card, amountSen: 87_500 }), line({ ...card, amountSen: -394 })], RULES);
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ amountSen: 87_106, chargeSen: 394 });
  });
});

describe('recognising whose money it is', () => {
  it('reads the acquirer, the trading day and the merchant number off the line', () => {
    const seen = recogniseAcquirer(RULES, {
      description: 'CR/CARD SALES MN 32410011 DATED 31072026', reference: '00113107',
    });
    expect(seen?.acquirerCode).toBe('MBB');
    expect(seen?.tradingDate).toBe('2026-07-31');
    expect(seen?.merchantNo).toBe('32410011');
  });

  it('recognises the other three real shapes', () => {
    expect(recogniseAcquirer(RULES, { description: '03999061714 PBB-PBCS AC 3', reference: '20260803000145' })?.acquirerCode).toBe('PBB');
    expect(recogniseAcquirer(RULES, { description: 'Book Transfer Third AEON CREDIT SERVICE', reference: 'MA458030287507' })?.acquirerCode).toBe('AEON');
    const hlb = recogniseAcquirer(RULES, { description: 'CA Credit Advice', reference: '00005992235 MERCHANT 20260616' });
    expect(hlb?.acquirerCode).toBe('HLB');
    expect(hlb?.tradingDate).toBe('2026-06-16');
  });

  it('says nothing about a line no rule claims', () => {
    expect(recogniseAcquirer(RULES, { description: 'CDM CASH DEPOSIT', reference: null })).toBeNull();
    expect(recogniseAcquirer(RULES, { description: 'LAU LEE YEN *', reference: 'Jaslyn' })).toBeNull();
  });

  it('takes a bank it has never seen from the rules it is given', () => {
    const seen = recogniseAcquirer([{ acquirerCode: 'RHB', pattern: 'RHB MERCHANT SETTLEMENT' }],
      { description: 'RHB MERCHANT SETTLEMENT 0099', reference: null });
    expect(seen?.acquirerCode).toBe('RHB');
  });

  it('names the rule that carries a broken pattern instead of throwing anonymously', () => {
    expect(() => recogniseAcquirer([{ acquirerCode: 'BAD', pattern: '(unclosed' }], { description: 'x', reference: null }))
      .toThrow(/BAD/);
  });
});

const batch = (over: Partial<PayableBatch> = {}): PayableBatch => ({
  id: 1, acquirerCode: 'MBB', fileName: 'mbb-0731.csv',
  periodFrom: '2026-07-31', periodTo: '2026-07-31',
  payableSen: 728448, outstandingSen: 728448,
  ...over,
});

const decide = (over: Partial<BankLine>, batches: PayableBatch[]) =>
  matchBankMovements({ movements: groupBankMovements([line(over)]), rules: RULES, batches })[0]!;

describe('matching a credit to the statement it settles', () => {
  it('claims the one statement owed exactly this, on the day the bank names', () => {
    const d = decide({}, [batch()]);
    expect(d.kind).toBe('PAYOUT');
    expect(d.batchId).toBe(1);
    expect(d.clue).toMatch(/mbb-0731\.csv/);
    expect(d.clue).toMatch(/2026-07-31/);
  });

  it('matches a split payout on its net, not on the gross that arrived', () => {
    const movements = groupBankMovements([
      line({ amountSen: 87500, reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' }),
      line({ amountSen: -394, reference: 'D90200808', description: 'DR/CARD SALES M/N 2259020 DATED 08082026' }),
    ]);
    const d = matchBankMovements({
      movements, rules: RULES,
      batches: [batch({ id: 7, periodFrom: '2026-08-08', periodTo: '2026-08-08', payableSen: 87106, outstandingSen: 87106 })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT');
    expect(d.batchId).toBe(7);
  });

  it('will not choose between two statements owed the same amount', () => {
    const d = decide({}, [batch({ id: 1 }), batch({ id: 2, fileName: 'other.csv' })]);
    expect(d.kind).toBe('PAYOUT_UNSURE');
    expect(d.candidates.map((b) => b.id)).toEqual([1, 2]);
    expect(d.clue).toMatch(/Pick the one/);
  });

  it('names both amounts when the day agrees and the money does not', () => {
    const d = decide({}, [batch({ outstandingSen: 700000 })]);
    expect(d.kind).toBe('PAYOUT_UNSURE');
    expect(d.clue).toMatch(/RM 7,000\.00/);
    expect(d.clue).toMatch(/RM 7,284\.48/);
  });

  it('says so when the acquirer is known and nothing of theirs is waiting', () => {
    const d = decide({}, [batch({ acquirerCode: 'PBB' })]);
    expect(d.kind).toBe('PAYOUT_NO_BATCH');
    expect(d.clue).toMatch(/MBB paid RM 7,284\.48 for 2026-07-31/);
    expect(d.clue).toMatch(/Reconcile the merchant report first/);
  });

  it('ignores a statement that has already been paid in full', () => {
    const d = decide({}, [batch({ outstandingSen: 0 })]);
    expect(d.kind).toBe('PAYOUT_NO_BATCH');
  });

  it('leaves everything that is not an acquirer alone', () => {
    expect(decide({ description: 'CDM CASH DEPOSIT', reference: null }, [batch()]).kind).toBe('OTHER');
    expect(decide({ description: 'MBB TO HLBB BANK', reference: 'MPV-1' }, [batch()]).kind).toBe('OTHER');
  });

  it('never reads money going OUT as an acquirer paying in', () => {
    const d = decide({ amountSen: -728448 }, [batch()]);
    expect(d.kind).toBe('OTHER');
    expect(d.batchId).toBeNull();
  });
});


describe('a credit that pays more than one statement', () => {
  const owed = (id: number, sen: number, day: string): PayableBatch => ({
    id, acquirerCode: 'PBB', fileName: `pbb-${day}.csv`,
    periodFrom: day, periodTo: day, payableSen: sen, outstandingSen: sen,
  });

  it('finds the one set of statements that adds up', () => {
    const found = exactCombination(
      [owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08'), owed(3, 400000, '2026-08-09')],
      350000,
    );
    expect(found.map((b) => b.id)).toEqual([1, 2]);
  });

  it('takes three of them, which is what Public Bank actually pays', () => {
    const found = exactCombination(
      [owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08'), owed(3, 400000, '2026-08-09')],
      750000,
    );
    expect(found.map((b) => b.id)).toEqual([1, 2, 3]);
  });

  it('suggests nothing when more than one set adds up', () => {
    const found = exactCombination([
      owed(1, 100000, '2026-08-07'), owed(2, 200000, '2026-08-08'),
      owed(3, 100000, '2026-08-09'), owed(4, 200000, '2026-08-10'),
    ], 300000);
    expect(found).toEqual([]);
  });

  it('leaves an ambiguous split to a person, still named as a payout', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([line({ amountSen: 300000, description: '03999061714 PBB-PBCS AC 3', reference: 'R' })]),
      rules: RULES,
      batches: [
        owed(1, 100000, '2026-08-07'), owed(2, 200000, '2026-08-08'),
        owed(3, 100000, '2026-08-09'), owed(4, 200000, '2026-08-10'),
      ],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_UNSURE');
    expect(d.split).toEqual([]);
    expect(d.candidates).toHaveLength(4);
  });

  it('will not take a near miss', () => {
    expect(exactCombination([owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08')], 350001)).toEqual([]);
  });

  it('never answers with a single statement — that is the other branch', () => {
    expect(exactCombination([owed(1, 350000, '2026-08-07')], 350000)).toEqual([]);
  });

  it('routes the whole thing through the matcher, with the sum named', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([line({
        amountSen: 350000, description: '03999061714 PBB-PBCS AC 3', reference: '20260810000145',
      })]),
      rules: RULES,
      batches: [owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08'), owed(3, 900000, '2026-08-09')],
    })[0]!;

    expect(d.kind).toBe('PAYOUT_SPLIT');
    expect(d.split).toEqual([{ batchId: 1, amountSen: 100000 }, { batchId: 2, amountSen: 250000 }]);
    expect(d.clue).toMatch(/2 of PBB's reports add up to RM 3,500\.00 exactly/);
    expect(d.clue).toMatch(/pbb-2026-08-07\.csv RM 1,000\.00 \+ pbb-2026-08-08\.csv RM 2,500\.00/);
  });

  it('prefers one statement owed exactly that over any combination', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([line({ amountSen: 350000, description: '03999061714 PBB-PBCS AC 3', reference: 'R' })]),
      rules: RULES,
      batches: [owed(9, 350000, '2026-08-10'), owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08')],
    })[0]!;
    expect(d.kind).toBe('PAYOUT');
    expect(d.batchId).toBe(9);
    expect(d.split).toEqual([]);
  });
});

describe('a credit the payment advice answers for', () => {
  const owed = (id: number, sen: number, day: string): PayableBatch => ({
    id, acquirerCode: 'PBB', fileName: `pbb-${day}.csv`,
    periodFrom: day, periodTo: day, payableSen: sen, outstandingSen: sen,
  });

  const SIX_DAYS = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-08'];
  const sixBatches = SIX_DAYS.map((day, i) => owed(i + 1, 100000 + i, day));
  const advice = (over: Partial<PayoutAdviceForMatch> = {}): PayoutAdviceForMatch => ({
    id: 51, acquirerCode: 'PBB', fileName: 'HOUZSCENTURY_IBG_100826.pdf',
    adviceDate: '2026-08-10',
    netSen: SIX_DAYS.reduce((s, _d, i) => s + 100000 + i, 0),
    days: SIX_DAYS.map((settledOn, i) => ({ settledOn, netSen: 100000 + i })),
    ...over,
  });
  const pbbCredit = (amountSen: number, bookedOn = '2026-08-10') =>
    line({ amountSen, bookedOn, description: '03999061714 PBB-PBCS AC 3', reference: '20260810000145' });

  it('allocates a payout across MORE reports than the search would ever try', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(advice().netSen)]),
      rules: RULES, batches: sixBatches, payouts: [advice()],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_SPLIT');
    expect(d.split).toEqual(SIX_DAYS.map((_day, i) => ({ batchId: i + 1, amountSen: 100000 + i })));
    expect(d.clue).toMatch(/PBB's payment advice of 2026-08-10 says/);
    expect(d.clue).toMatch(/pays 6 reports/);
  });

  it('claims a single report by the advice, and says the advice said so', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(100000)]),
      rules: RULES,
      batches: [owed(1, 100000, '2026-08-07')],
      payouts: [advice({ netSen: 100000, days: [{ settledOn: '2026-08-07', netSen: 100000 }] })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT');
    expect(d.batchId).toBe(1);
    expect(d.clue).toMatch(/payment advice of 2026-08-10 says this RM 1,000\.00 credit pays pbb-2026-08-07\.csv/);
  });

  it('adds up the advice days that fall inside one report', () => {
    const spanning: PayableBatch = {
      id: 4, acquirerCode: 'PBB', fileName: 'pbb-weekend.csv',
      periodFrom: '2026-08-07', periodTo: '2026-08-08', payableSen: 350000, outstandingSen: 350000,
    };
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000)]),
      rules: RULES, batches: [spanning],
      payouts: [advice({
        netSen: 350000,
        days: [{ settledOn: '2026-08-07', netSen: 100000 }, { settledOn: '2026-08-08', netSen: 250000 }],
      })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT');
    expect(d.batchId).toBe(4);
  });

  it('believes the advice over a single report owed the same amount', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000)]),
      rules: RULES,
      batches: [owed(9, 350000, '2026-08-10'), owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08')],
      payouts: [advice({
        netSen: 350000,
        days: [{ settledOn: '2026-08-07', netSen: 100000 }, { settledOn: '2026-08-08', netSen: 250000 }],
      })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_SPLIT');
    expect(d.split).toEqual([{ batchId: 1, amountSen: 100000 }, { batchId: 2, amountSen: 250000 }]);
    expect(d.clue).toMatch(/payment advice/);
  });

  it('falls back to the search when a day the advice names has no report waiting', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000)]),
      rules: RULES,
      batches: [owed(1, 100000, '2026-08-07')],
      payouts: [advice({
        netSen: 350000,
        days: [{ settledOn: '2026-08-07', netSen: 100000 }, { settledOn: '2026-08-08', netSen: 250000 }],
      })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_UNSURE');
    expect(d.clue).toMatch(/no single report/);
  });

  it('falls back when a report has been partly paid since the advice was written', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000)]),
      rules: RULES,
      batches: [
        { ...owed(1, 100000, '2026-08-07'), outstandingSen: 60000 },
        owed(2, 250000, '2026-08-08'),
      ],
      payouts: [advice({
        netSen: 350000,
        days: [{ settledOn: '2026-08-07', netSen: 100000 }, { settledOn: '2026-08-08', netSen: 250000 }],
      })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_UNSURE');
  });

  it('ignores another acquirer’s advice, whatever its amount', () => {
    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(100000)]),
      rules: RULES,
      batches: [owed(1, 100000, '2026-08-07')],
      payouts: [advice({ acquirerCode: 'MBB', netSen: 100000, days: [{ settledOn: '2026-08-07', netSen: 100000 }] })],
    })[0]!;
    expect(d.kind).toBe('PAYOUT');
    expect(d.clue).not.toMatch(/advice/);
  });

  it('tells two same-amount advices apart by the day the credit landed', () => {
    const twoOfEach = [
      owed(1, 100000, '2026-08-07'), owed(2, 250000, '2026-08-08'),
      owed(3, 100000, '2026-09-07'), owed(4, 250000, '2026-09-08'),
    ];
    const august = advice({
      id: 51, adviceDate: '2026-08-10', netSen: 350000,
      days: [{ settledOn: '2026-08-07', netSen: 100000 }, { settledOn: '2026-08-08', netSen: 250000 }],
    });
    const september = advice({
      id: 52, adviceDate: '2026-09-10', netSen: 350000,
      days: [{ settledOn: '2026-09-07', netSen: 100000 }, { settledOn: '2026-09-08', netSen: 250000 }],
    });

    const d = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000, '2026-09-10')]),
      rules: RULES, batches: twoOfEach, payouts: [august, september],
    })[0]!;
    expect(d.kind).toBe('PAYOUT_SPLIT');
    expect(d.split).toEqual([{ batchId: 3, amountSen: 100000 }, { batchId: 4, amountSen: 250000 }]);

    const undecided = matchBankMovements({
      movements: groupBankMovements([pbbCredit(350000, '2026-09-12')]),
      rules: RULES, batches: twoOfEach, payouts: [august, september],
    })[0]!;
    expect(undecided.kind).toBe('PAYOUT_UNSURE');
  });
});

describe('names on the bank and in the books', () => {
  it('agree when the bank\'s text carries a word of the payee', () => {
    expect(namesAgree("Rental - Jun'26 PARVEEN AND NAVINDER 20260606HLBBMYKL", 'NAVINDER SINGH GILL')).toBe(true);
    expect(namesAgree('JomPAY Bill Payment TENAGA NASIONAL BERHAD CIBJOM3004', 'TENAGA NASIONAL BERHAD')).toBe(true);
    expect(namesAgree('2990 Home PV-000050 HOUZS VENTURE HOLDING SDN. BHD.', 'HOUZS VENTURE HOLDING SDN BHD')).toBe(true);
  });

  it('survive the bank cutting a name short', () => {
    expect(namesAgree('6598159943 PENGURUSAN AIR SELANGO CIBJOM', 'AIR SELANGOR')).toBe(true);
  });

  it('do not agree on company boilerplate alone, or when the books name nobody', () => {
    expect(namesAgree('Fund Transfer SDN BHD PAYMENT', 'CATRON TRADING SDN BHD')).toBe(false);
    expect(namesAgree('LAU LEE YEN', null)).toBe(false);
    expect(namesAgree('LAU LEE YEN', 'Payment received (transfer) — 2990-SO-2606-001')).toBe(false);
  });
});

describe('the obvious entry for a movement', () => {
  const ledger = [
    { jeNo: 'JE-1', entryDate: '2026-06-06', sourceType: 'PV', sourceDocNo: 'HPV-2606-023', debitSen: 0, creditSen: 4500000, partyName: 'NAVINDER SINGH GILL' },
    { jeNo: 'JE-2', entryDate: '2026-06-03', sourceType: 'PV', sourceDocNo: 'HPV-2606-003', debitSen: 0, creditSen: 287212, partyName: 'Internal transfer to 310-0030' },
    { jeNo: 'JE-3', entryDate: '2026-06-10', sourceType: 'PV', sourceDocNo: 'HPV-2606-008', debitSen: 0, creditSen: 100000, partyName: 'VIVIAN CHOW WAI MAN' },
    { jeNo: 'JE-4', entryDate: '2026-06-11', sourceType: 'PV', sourceDocNo: 'HPV-2606-009', debitSen: 0, creditSen: 100000, partyName: 'LOO WEN WEI' },
  ];
  const mv = (over: Partial<{ bookedOn: string; amountSen: number; description: string; reference: string | null }> = {}) => ({
    bookedOn: '2026-06-06', amountSen: -4500000, description: 'CIB Instant Transfer at DIO', reference: "Rental - Jun'26 PARVEEN AND NAVINDER", ...over,
  });

  it('is the one same-amount entry the bank names, days apart or not', () => {
    expect(obviousEntryFor(mv(), ledger, new Set())?.jeNo).toBe('JE-1');
    expect(obviousEntryFor(mv({ bookedOn: '2026-06-10' }), ledger, new Set())?.jeNo).toBe('JE-1');
  });

  it('is nothing when the amount agrees but the name does not — that is a hand\'s call', () => {
    expect(obviousEntryFor(mv({ reference: 'Rental - PARVEEN' }), ledger, new Set())).toBeNull();
  });

  it('is nothing when two entries carry the amount, even if one is named', () => {
    expect(obviousEntryFor(mv({ bookedOn: '2026-06-10', amountSen: -100000, reference: 'VIVIAN CHOW' }), ledger, new Set())).toBeNull();
  });

  it('is nothing when the only entry is already claimed', () => {
    expect(obviousEntryFor(mv(), ledger, new Set(['JE-1']))).toBeNull();
  });
});

describe('a movement the bank itself reversed', () => {
  const ref = (id: string) => `Alliance PV-000035 2990 HOME SDN. BHD. 20260604HLBBMYKL010OCB${id}`;
  const mv = (id: number, over: Partial<ReversalSource> = {}): ReversalSource => ({
    id, lineNo: id, bookedOn: '2026-06-04', description: 'CIB Instant Transfer at DIO',
    reference: ref('02763120'), amountSen: -287275, ...over,
  });
  const reversal = (id: number, over: Partial<ReversalSource> = {}) =>
    mv(id, { description: 'CIB Instant Transfer Reversal at DIO', amountSen: 287275, ...over });
  const ids = (pairs: ReturnType<typeof bankReversalPairs<ReversalSource>>) => pairs.map((p) => [p.original.id, p.reversal.id]);

  it('pairs the reversal with the movement carrying its reference, not with the retry', () => {
    expect(ids(bankReversalPairs([
      mv(14),
      mv(18, { reference: '2990 Fund Tranfer 2990 HOME SDN. BHD. 20260604HLBBMYKL010OCB03546681' }),
      reversal(20),
    ]))).toEqual([[14, 20]]);
  });

  it('forgives the spacing and the case of the reference, and the order the lines arrive in', () => {
    expect(ids(bankReversalPairs([
      reversal(20, { reference: `  ${ref('02763120').toLowerCase()}  ` }),
      mv(14),
    ]))).toEqual([[14, 20]]);
  });

  it("refuses a pair without the bank's word, a shared reference, or the money cancelling", () => {
    expect(bankReversalPairs([mv(1), mv(2, { amountSen: 287275 })])).toEqual([]);
    expect(bankReversalPairs([mv(1, { reference: null }), reversal(2, { reference: null })])).toEqual([]);
    expect(bankReversalPairs([mv(1, { reference: '   ' }), reversal(2, { reference: '   ' })])).toEqual([]);
    expect(bankReversalPairs([mv(1, { reference: ref('03546681') }), reversal(2)])).toEqual([]);
    expect(bankReversalPairs([mv(1), reversal(2, { amountSen: 287200 })])).toEqual([]);
    expect(bankReversalPairs([mv(1, { bookedOn: '2026-06-05' }), reversal(2)])).toEqual([]);
    expect(bankReversalPairs([reversal(1, { amountSen: -287275 }), reversal(2)])).toEqual([]);
  });

  it('gives each reversal one original, the earliest still unpaired, and never an original twice', () => {
    expect(ids(bankReversalPairs([mv(1), mv(2), reversal(3), reversal(4)]))).toEqual([[1, 3], [2, 4]]);
    expect(ids(bankReversalPairs([mv(1), reversal(3), reversal(4)]))).toEqual([[1, 3]]);
  });
});

describe('the voucher a bank line names', () => {
  const pv = (jeNo: string, entryDate: string, doc: string, creditSen: number) =>
    ({ jeNo, entryDate, sourceType: 'PV', sourceDocNo: doc, debitSen: 0, creditSen, partyName: null, notes: null });
  const LEDGER = [
    pv('2990-JE-2610-0362', '2026-10-15', '2990-HPV-2610-018', 266711),
    pv('2990-JE-2610-0447', '2026-10-06', '2990-HPV-2610-009', 1802079),
    pv('2990-JE-2611-0135', '2026-11-02', '2990-HPV-2611-011', 114006),
    pv('HC-JE-2609-0300', '2026-09-20', 'HC-MPV-2609-012', 2338100),
    { jeNo: '2990-JE-2610-0263', entryDate: '2026-10-22', sourceType: 'SOPAY', sourceDocNo: '75c8212b-f5f6-4845-95c9-339d29683bb4', debitSen: 168200, creditSen: 0 },
  ];
  const mv = (bookedOn: string, amountSen: number, description: string, reference: string | null) => ({ bookedOn, amountSen, description, reference });

  it('reads formal and Draft numbers out of the words, with or without the company prefix', () => {
    expect(voucherNumbersIn('Fund Trf fr CA to CA-Internet(B) 10-0015 0017 0026 2990-HPV-2610-018 HOUZS VENTURE HOLDING')).toEqual(['2990-HPV-2610-018']);
    expect(voucherNumbersIn('CIB Instant Transfer at DIO SHOWROOM_DECO 2990-Draft-2610-006 LOO WEN WEI 20261030HLBBMYKL')).toEqual(['2990-DRAFT-2610-006']);
    expect(voucherNumbersIn('DUITNOW PAYPRX DR MPV-2609-012 INVOICE JULY 2026')).toEqual(['MPV-2609-012']);
    expect(voucherNumbersIn('Instant Transfer YEAP KAR CHUN Yeap Kar Chun')).toEqual([]);
  });

  it('is the voucher named, twelve days before the payment', () => {
    expect(voucherEntryFor(mv('2026-10-27', -266711, 'Fund Trf fr CA to CA-Internet(B)', '10-0015 0017 0026 2990-HPV-2610-018 HOUZS VENTURE HOLDING'), LEDGER, new Set()))
      .toMatchObject({ jeNo: '2990-JE-2610-0362', amountSen: -266711, daysApart: 12 });
  });

  it('reads the Draft number a payment went out under through to the number the voucher took at Checked', () => {
    const former = new Map([['2990-DRAFT-2610-006', ['2990-HPV-2610-009']]]);
    expect(voucherEntryFor(mv('2026-10-30', -1802079, 'CIB Instant Transfer at DIO', 'SHOWROOM_DECO 2990-Draft-2610-006 LOO WEN WEI 20261030HLBBMYKL'), LEDGER, new Set(), former))
      .toMatchObject({ jeNo: '2990-JE-2610-0447', daysApart: 24 });
    expect(voucherEntryFor(mv('2026-10-30', -1802079, 'CIB Instant Transfer at DIO', 'SHOWROOM_DECO 2990-Draft-2610-006 LOO WEN WEI'), LEDGER, new Set())).toBeNull();
  });

  it('takes the number as Maybank prints it, without the company prefix', () => {
    expect(voucherEntryFor(mv('2026-09-23', -2338100, 'DUITNOW PAYPRX DR MPV-2609-012 INVOICE JULY 2026', null), LEDGER, new Set())?.jeNo).toBe('HC-JE-2609-0300');
  });

  it('is nothing when the amount differs, the entry is already matched, or the voucher is not ours', () => {
    expect(voucherEntryFor(mv('2026-11-06', -900, 'Fund Trf fr CA to CA-Internet(B)', 'HOUZS VENTURE HOLDING SDN. BHD. Short Transfer 2990-HPV-2611-011'), LEDGER, new Set())).toBeNull();
    expect(voucherEntryFor(mv('2026-10-27', -266711, 'Fund Trf', '2990-HPV-2610-018'), LEDGER, new Set(['2990-JE-2610-0362']))).toBeNull();
    expect(voucherEntryFor(mv('2026-10-28', 168200, 'Fund Transfer at DIO', 'REFUND TO 2990 HC-HPV-2610-113 HOUZS CENTURY SDN. BHD.'), LEDGER, new Set())).toBeNull();
    expect(voucherEntryFor(mv('2026-10-27', 266711, 'Fund Trf', '2990-HPV-2610-018'), LEDGER, new Set())).toBeNull();
  });

  it('leaves two named vouchers of the same amount to a person', () => {
    const twin = [...LEDGER, pv('2990-JE-2610-0363', '2026-10-15', '2990-HPV-2610-019', 266711)];
    expect(voucherEntryFor(mv('2026-10-27', -266711, 'Fund Trf', '2990-HPV-2610-018 2990-HPV-2610-019'), twin, new Set())).toBeNull();
    const other = [...LEDGER, pv('2990-JE-2610-0364', '2026-10-15', '2990-HPV-2610-020', 50000)];
    expect(voucherEntryFor(mv('2026-10-27', -266711, 'Fund Trf', '2990-HPV-2610-018 2990-HPV-2610-020'), other, new Set())?.jeNo).toBe('2990-JE-2610-0362');
  });
});

describe('a voucher the bank paid weeks later', () => {
  const ledger = [
    { jeNo: 'JE-2610-0497', entryDate: '2026-10-14', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-256', debitSen: 0, creditSen: 16090, partyName: 'TT DOTCOM SDN BHD' },
    { jeNo: 'JE-2611-0109', entryDate: '2026-11-02', sourceType: 'ACJ', sourceDocNo: 'HPV-2611-012', debitSen: 0, creditSen: 9435, partyName: 'TM UNIFI' },
    { jeNo: 'JE-2610-0300', entryDate: '2026-10-03', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-100', debitSen: 0, creditSen: 9435, partyName: 'TM UNIFI' },
    { jeNo: 'JE-2604-0001', entryDate: '2026-04-01', sourceType: 'ACJ', sourceDocNo: 'HPV-2604-001', debitSen: 0, creditSen: 9435, partyName: 'TM UNIFI' },
    { jeNo: 'JE-2612-0001', entryDate: '2026-12-01', sourceType: 'PV', sourceDocNo: 'TC-HPV-2612-001', debitSen: 0, creditSen: 9435, partyName: 'TM UNIFI' },
    { jeNo: 'OR-1', entryDate: '2026-10-01', sourceType: 'RCT', sourceDocNo: 'OR-1', debitSen: 9435, creditSen: 0, partyName: 'A TENANT' },
  ];
  const later = { paidLaterDays: ENTRY_PAID_LATER_DAYS };

  it('offers a payment its voucher from weeks before, marked late, after the week\'s', () => {
    const got = entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: -9435 }, ledger, new Set(), later);
    expect(got.map((e) => [e.jeNo, e.late === true])).toEqual([
      ['JE-2611-0109', false], ['JE-2610-0300', true],
    ]);
    expect(entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: -16090 }, ledger, new Set(), later)[0]?.jeNo).toBe('JE-2610-0497');
  });

  it('keeps to the week when not asked — the obvious-ones rule', () => {
    expect(entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: -16090 }, ledger, new Set())).toEqual([]);
    expect(obviousEntryFor({ bookedOn: '2026-11-05', amountSen: -16090, description: 'TT DOTCOM SDN BHD', reference: null }, ledger, new Set())).toBeNull();
  });

  it('never reaches past half a year, nor forward, nor for money in, nor to a claimed entry', () => {
    const got = entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: -9435 }, ledger, new Set(['JE-2610-0300']), later).map((e) => e.jeNo);
    expect(got).toEqual(['JE-2611-0109']);
    expect(entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: 9435 }, ledger, new Set(), later)).toEqual([]);
  });

  it('reads the account number the bank carries against what the voucher was for', () => {
    expect(numbersAgree('7038429614 DBSAUXIX22611051005Y TM UNIFI', 'Internet 2026-11 7038429614 — TC-HPV-2611-077')).toBe(true);
    expect(numbersAgree('29495918072317 DBPB995Q TT DOTCOM', 'Internet 2026-10 294959180723 — TC-HPV-2611-139')).toBe(true);
    expect(numbersAgree('7038152109 DB2JQ1ME TM UNIFI', 'Internet 2026-11 7038429614')).toBe(false);
    expect(numbersAgree('7038152109 DB2JQ1ME TM UNIFI', 'SKYLINE A-18-11 WIFI NOV 26')).toBe(false);
    expect(numbersAgree('KSBIV0020357(D4713) 20261105HLBBMYKL010OCB51764234', 'KSBIV0020355(C1210) 20261105HLBBMYKL010OCB51767234')).toBe(false);
  });

  it('puts the entry whose account number agrees first, and says what each was for', () => {
    const cands = entryCandidatesFor({ bookedOn: '2026-11-05', amountSen: -9435 }, ledger, new Set(), later);
    const detailOf = new Map([['JE-2611-0109', 'SKYLINE A-18-11 WIFI NOV 26'], ['JE-2610-0300', 'Internet 2026-10 7038429614']]);
    const got = withDetail(cands, '7038429614 DBSAUXIX TM UNIFI', detailOf);
    expect(got.map((e) => [e.jeNo, e.numberAgrees, e.detail])).toEqual([
      ['JE-2610-0300', true, 'Internet 2026-10 7038429614'],
      ['JE-2611-0109', false, 'SKYLINE A-18-11 WIFI NOV 26'],
    ]);
  });
});

describe('older payment vouchers the month list does not show', () => {
  const ledger = [
    { jeNo: 'JE-2610-0715', entryDate: '2026-10-23', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-360', debitSen: 0, creditSen: 14420, partyName: 'U MOBILE SDN. BHD.' },
    { jeNo: 'JE-2610-0594', entryDate: '2026-10-19', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-303', debitSen: 0, creditSen: 3500, partyName: 'U MOBILE SDN. BHD.' },
    { jeNo: 'JE-2610-0001', entryDate: '2026-10-01', sourceType: 'RCT', sourceDocNo: 'OR-1', debitSen: 5000, creditSen: 0, partyName: 'A TENANT' },
    { jeNo: 'JE-2604-0001', entryDate: '2026-04-01', sourceType: 'ACJ', sourceDocNo: 'HPV-2604-001', debitSen: 0, creditSen: 9435, partyName: 'TM UNIFI' },
    { jeNo: 'JE-2611-0005', entryDate: '2026-11-03', sourceType: 'PV', sourceDocNo: 'TC-HPV-2611-005', debitSen: 0, creditSen: 7210, partyName: 'U MOBILE' },
    { jeNo: 'JE-2610-0900', entryDate: '2026-10-30', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-400', debitSen: 0, creditSen: 1000, partyName: 'SHOWN' },
  ];
  const opts = { periodFrom: '2026-11-01', shown: new Set(['JE-2610-0900']), claimed: new Set(['JE-2610-0594']), days: ENTRY_PAID_LATER_DAYS };

  it('lists the unclaimed payments of the half year before the month, newest first', () => {
    expect(olderPaymentsWaiting(ledger, opts).map((e) => e.jeNo)).toEqual(['JE-2610-0715']);
  });

  it('leaves out money in, a claimed voucher, one already listed, one past half a year and the month\'s own', () => {
    const got = olderPaymentsWaiting(ledger, { ...opts, claimed: new Set(), shown: new Set() }).map((e) => e.jeNo);
    expect(got).toEqual(['JE-2610-0900', 'JE-2610-0715', 'JE-2610-0594']);
    expect(olderPaymentsWaiting(ledger, { ...opts, periodFrom: 'not a day' })).toEqual([]);
  });
});
