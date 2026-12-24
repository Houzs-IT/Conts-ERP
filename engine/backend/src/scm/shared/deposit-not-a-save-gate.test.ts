import { describe, expect, test } from 'vitest';
import { collectProcessingGateProblems, type ProcessingGateFacts } from './so-save-problems';

const facts = (over: Partial<ProcessingGateFacts> = {}): ProcessingGateFacts => ({
  procDate: '2026-09-01',
  delivDate: '2026-09-20',
  todayMY: '2026-08-18',
  completeness: { hasCustomerName: true, hasAddress: true, hasPostcode: true },
  ...over,
});

const codes = (o: ProcessingGateFacts): string[] =>
  collectProcessingGateProblems(o).map((p) => p.code);

describe('the deposit never blocks a save (owner 2026-08-20)', () => {
  test('a Processing Date on a wholly unpaid order raises nothing', () => {
    expect(collectProcessingGateProblems(facts())).toEqual([]);
  });

  test('no caller can restore the refusal by handing over deposit facts', () => {
    const withDepositFacts = {
      ...facts(),
      deposit: { paidSen: 0, totalSen: 500_000 },
    } as ProcessingGateFacts;
    expect(codes(withDepositFacts)).not.toContain('processing_date_unpaid');
    expect(collectProcessingGateProblems(withDepositFacts)).toEqual([]);
  });

  test('the gate takes no company code — there is no per-company money rule left', () => {
    expect(Object.keys(facts())).not.toContain('companyCode');
  });

  test('customer / address / postcode still refuse', () => {
    const problems = codes(facts({
      completeness: { hasCustomerName: false, hasAddress: false, hasPostcode: false },
    }));
    expect(problems.filter((c) => c === 'processing_date_incomplete')).toHaveLength(3);
  });

  test('a missing delivery date still refuses', () => {
    expect(codes(facts({ delivDate: null }))).toContain('processing_date_incomplete');
  });

  test('the date rules still refuse', () => {
    expect(codes(facts({ procDate: '2026-09-25' }))).toContain('processing_after_delivery');
    expect(codes(facts({ procDate: '2026-08-01' }))).toContain('processing_date_past');
  });
});
