/* The sums of changing a booked bill (ap-invoice-change.ts). */
import { describe, expect, test } from 'vitest';
import { billOfEntry, changeBill, compareLines, depositOf, differences, isChangeEntry, nextChangeNo, noteWithTotal, type BookedLine } from './ap-invoice-change';
import { poChanges, poGate } from './request-revision-pos';

const line = (code: string, sen: number, over: Partial<BookedLine> = {}): BookedLine =>
  ({ description: `on ${code}`, debit_account_code: code, amount_sen: sen, department: 'supply', project_id: 7, sub_department_id: null, unit_id: null, source_request_line_id: null, ...over });
const paper = (description: string, oldSen: number, newSen: number, accountCode: string) => ({ description, oldSen, newSen, accountCode });
const change = (lines: BookedLine[], paidSen: number, rows: ReturnType<typeof paper>[], total: number) => changeBill({ lines, paidSen }, differences(rows, 7), total);
const sums = (r: ReturnType<typeof changeBill>) => (r.ok ? { total: r.totalSen, lines: r.lines.map((l) => [l.debit_account_code, l.amount_sen]), entry: r.entry.map((l) => [l.debit_account_code, l.amount_sen]), credit: r.creditSen } : r);

describe('the entry numbers of a change', () => {
  test('a change belongs to its bill, and is numbered after the last', () => {
    expect([billOfEntry('API-2611-010-C2'), billOfEntry('API-2611-010')]).toEqual(['API-2611-010', 'API-2611-010']);
    expect([isChangeEntry('API-2611-010-C2'), isChangeEntry('API-2611-010')]).toEqual([true, false]);
    expect(nextChangeNo('API-2611-010', [])).toBe('API-2611-010-C1');
    expect(nextChangeNo('API-2611-010', ['API-2611-010-C1', 'API-2611-010-C10', 'API-2611-011-C4'])).toBe('API-2611-010-C11');
  });
});

describe('changing a bill', () => {
  test('10,000 to 12,000 with 5,000 paid: only the 2,000 is booked', () => {
    expect(sums(change([line('610', 1_000_000)], 500_000, [paper('Wardrobe', 0, 200_000, '610')], 1_200_000)))
      .toEqual({ total: 1_200_000, lines: [['610', 1_000_000], ['610', 200_000]], entry: [['610', 200_000]], credit: 0 });
  });
  test('one item out and another in, on their own accounts', () => {
    expect(sums(change([line('610', 600_000), line('620', 400_000)], 0, [paper('Sink', 100_000, 0, '620'), paper('Wardrobe', 0, 300_000, '630')], 1_200_000)))
      .toEqual({ total: 1_200_000, lines: [['610', 600_000], ['620', 300_000], ['630', 300_000]], entry: [['620', -100_000], ['630', 300_000]], credit: 0 });
  });
  test('below what was paid: the bill stops at what was paid and the rest is a credit note', () => {
    expect(sums(change([line('610', 1_000_000)], 500_000, [paper('Kitchen', 1_000_000, 400_000, '610')], 400_000)))
      .toEqual({ total: 500_000, lines: [['610', 500_000]], entry: [['610', -500_000]], credit: 100_000 });
  });
  test('an account the bill has not enough on is refused in words', () => {
    const r = change([line('610', 600_000), line('620', 400_000)], 0, [paper('Sink', 500_000, 0, '620')], 500_000);
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining('RM 5,000.00 comes off account 620') });
  });
  test('the entry always moves what the bill moves, whatever the split', () => {
    for (const paid of [0, 333_333, 999_999]) {
      const r = change([line('610', 333_334), line('610', 333_333), line('620', 333_333)], paid, [paper('a', 100_001, 0, '610'), paper('b', 0, 7, '640')], 899_999 + 7);
      if (!r.ok) throw new Error(r.message);
      expect(r.entry.reduce((n, l) => n + l.amount_sen, 0)).toBe(r.totalSen - 1_000_000);
      expect(r.totalSen - r.creditSen).toBe(900_006);
      expect(r.lines.every((l) => l.amount_sen > 0)).toBe(true);
    }
  });
});

describe('the deposit nobody has paid', () => {
  test('keeps its percentage, and its note says the new total', () => {
    const q = { note: 'Deposit 50% of RM 10,000.00 · kitchen', amountSen: 500_000 };
    expect(depositOf(q, 1_000_000, 1_200_000)).toBe(600_000);
    expect(noteWithTotal(q.note, 1_200_000)).toBe('Deposit 50% of RM 12,000.00 · kitchen');
    expect(depositOf({ note: null, amountSen: 300_000 }, 1_000_000, 1_200_000)).toBe(360_000);
  });
});

test('old beside new, by their words', () => {
  expect(compareLines([{ description: 'Kitchen cabinet', amountSen: 900 }, { description: 'Sink', amountSen: 100 }], [{ description: 'KITCHEN  CABINET', amountSen: 950 }, { description: 'Wardrobe', amountSen: 200 }]))
    .toEqual([{ description: 'Kitchen cabinet', oldSen: 900, newSen: 950 }, { description: 'Sink', oldSen: 100, newSen: 0 }, { description: 'Wardrobe', oldSen: 0, newSen: 200 }]);
});

describe('the purchase order', () => {
  const po = (totalSen: number, wasTotalSen: number | null, received = false) => ({ totalSen, wasTotalSen, received });
  test('agrees once it says the new total, or moved by the same amount', () => {
    expect(poGate([po(1_000_000, 1_000_000)], { oldSen: 1_000_000, newSen: 1_200_000 })).toEqual({ state: 'OFF', totalSen: 1_000_000, gapSen: 200_000 });
    expect(poGate([po(1_200_000, 1_000_000)], { oldSen: 1_000_000, newSen: 1_200_000 }).state).toBe('AGREES');
    expect(poGate([po(1_000_000, 1_000_000, true), po(200_000, null)], { oldSen: 1_000_000, newSen: 1_200_000 }).state).toBe('AGREES');
    expect(poGate([po(700_000, 500_000)], { oldSen: 1_000_000, newSen: 1_200_000 }).state).toBe('AGREES');
    expect(poGate([], { oldSen: 1_000_000, newSen: 1_200_000 }).state).toBe('OFF');
  });
  test('goods received and a lower total: finance handles it', () => {
    expect(poGate([po(1_000_000, 1_000_000, true)], { oldSen: 1_000_000, newSen: 800_000 }).state).toBe('LOCKED');
    expect(poGate([po(1_000_000, 1_000_000)], { oldSen: 1_000_000, newSen: 800_000 }).state).toBe('OFF');
  });
  test('what was changed on it, even when a line was written anew', () => {
    const l = (id: string, name: string, sen: number) => ({ id, name, code: null, qty: 1, sen });
    expect(poChanges([l('1', 'Kitchen', 900), l('2', 'Sink', 100)], [l('1', 'Kitchen', 900), l('9', 'Sink', 150), l('3', 'Wardrobe', 200)]))
      .toEqual([{ name: 'Sink', beforeSen: 100, nowSen: 150 }, { name: 'Wardrobe', beforeSen: 0, nowSen: 200 }]);
  });
});
