/* What AutoCount's payments to suppliers were for (owner, 28 Dec 2026). They name no bill, so a payment's line is read as
   paying the supplier's nearest bill with its amount: for one project, else in all; else the voucher's lines to the supplier
   together; else every bill of the supplier alike. Pinned: which bill it is, and that the parts add up to what was paid. */
import { describe, expect, test } from 'vitest';
import { paidFor, shareOver, type Cost, type KeptBill } from '../src/conts/autocount-payments';

const cost = (code: string, sen: number, project: string | null = 'P-1', words: string | null = null): Cost => ({ code, project, words, sen });
const bill = (no: string, day: string, ...costs: Cost[]): KeptBill => ({ no, day, costs });
const DAY = '2026-10-15';
/** Each line's parts as [account, amount]. */
const read = (sens: number[], ...bills: KeptBill[]) => paidFor(DAY, sens, bills).map((parts) => parts.map((c) => [c.code, c.sen]));

describe("AutoCount's payments by their amounts", () => {
  test('one project of a bill, before a whole bill', () => {
    const two = bill('PI-1', '2026-10-01', cost('601-0010', 700), cost('602-0010', 300), cost('603-0000', 1_000, 'P-2'));
    expect(read([1_000], two)).toEqual([[['601-0010', 700], ['602-0010', 300]]]);
    expect(read([2_000], two)).toEqual([[['601-0010', 700], ['602-0010', 300], ['603-0000', 1_000]]]);
    expect(read([2_000], two, bill('PI-2', '2026-07-01', cost('620-0000', 2_000)))).toEqual([[['620-0000', 2_000]]]);
  });

  test('the nearest day of several, before or after the payment, but none more than a month after', () => {
    const on = (no: string, day: string, code: string) => bill(no, day, cost(code, 500));
    expect(read([500], on('PI-1', '2026-06-15', '601-0010'), on('PI-2', '2026-10-01', '602-0010'), on('PI-3', '2026-11-15', '603-0000'))).toEqual([[['602-0010', 500]]]);
    expect(read([500], on('PI-1', '2026-06-15', '601-0010'), on('PI-3', '2026-11-15', '603-0000'))).toEqual([[['603-0000', 500]]]);
    // The two are as near: the first by its number.
    expect(read([500], on('PI-9', '2026-10-14', '601-0010'), on('PI-8', '2026-10-16', '602-0010'))).toEqual([[['602-0010', 500]]]);
    // 16 November is 32 days after: it is only one of the supplier's bills.
    expect(read([500], on('PI-1', '2026-06-15', '601-0010'), on('PI-4', '2026-11-16', '603-0000'))).toEqual([[['601-0010', 500]]]);
  });

  test("a voucher's lines together, each its share of the bill, when one has no bill of its own", () => {
    const rent = bill('PI-1', '2026-10-10', cost('652-0000', 3_300), cost('650-0120', -300));
    // 1,000 and 2,000 of 3,000; the largest takes what rounding leaves.
    expect(read([1_000, 2_000], rent)).toEqual([[['652-0000', 1_100], ['650-0120', -100]], [['652-0000', 2_200], ['650-0120', -200]]]);
    // A line with a bill of its own keeps it.
    expect(read([1_000, 2_000], rent, bill('PI-2', '2026-10-01', cost('651-0000', 2_000)))[1]).toEqual([['651-0000', 2_000]]);
  });

  test("every bill of the supplier alike when none has the amount, less what is hardly any of them", () => {
    const bills = [bill('PI-1', '2026-09-01', cost('601-0010', 6_000), cost('602-0010', 3_000)), bill('PI-2', '2026-12-31', cost('601-0010', 600), cost('604-0000', 400))];
    const [parts] = paidFor(DAY, [100], bills);
    expect(parts!.map((c) => [c.code, c.sen])).toEqual([['601-0010', 69], ['602-0010', 31]]);
    expect(parts!.every((c) => /shared as the supplier’s bills are/.test(c.words!))).toBe(true);
    // One account is no guess, and says nothing; the Cleaning team's is apart from the same account of others'.
    expect(paidFor(DAY, [100], [bill('PI-1', '2026-09-01', cost('651-0000', 900, 'P-1', 'Rent'))])).toEqual([[{ code: '651-0000', project: null, words: null, sen: 100 }]]);
    expect(paidFor(DAY, [100], [bill('PI-1', '2026-09-01', cost('670-0010', 500, 'CLEANING'), cost('670-0010', 300), cost('670-0010', 200, 'P-2'))])[0]!.map((c) => [c.project, c.sen])).toEqual([['CLEANING', 50], [null, 50]]);
  });

  test('money a supplier gave back, the same way; nothing for a supplier with no bill', () => {
    expect(read([-400], bill('PI-1', '2026-10-01', cost('601-0010', 300), cost('602-0010', 100)))).toEqual([[['601-0010', -300], ['602-0010', -100]]]);
    expect(read([500, 600])).toEqual([[], []]);
    expect(read([500], bill('PI-1', '2026-10-01', cost('601-0010', 500), cost('601-0010', -500)))).toEqual([[]]);
  });

  test('a part payment over the lines of a bill, to the sen', () => {
    const lines = [{ sen: 10_000, id: 'a' }, { sen: 10_001, id: 'b' }, { sen: 9_999, id: 'c' }];
    expect(shareOver(10_000, lines).map((l) => l.sen)).toEqual([3_333, 3_334, 3_333]);
    expect(shareOver(30_000, lines)).toEqual(lines);
    expect(shareOver(1, lines)).toEqual([{ sen: 1, id: 'b' }]);
    expect(shareOver(5_000, [])).toEqual([]);
  });
});
