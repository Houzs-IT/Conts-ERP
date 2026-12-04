/* A posted voucher's journal lines rebuilt in place take what finance charged owners on them (conts/owner-charges-carry.ts,
   migration 0440): each charged line goes to the rebuilt row on the same account for the same amount, the same line
   number first; no row to go to is refused. Before 0440, and with nothing charged, the rows are left as they were. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { carryOwnerCharges } from '../src/conts/owner-charges-carry';

const LINES: Row[] = [
  { id: 'jl1', journal_entry_id: 'je-1', line_no: 1, account_code: '650-0120', debit_sen: 38_985, credit_sen: 0 },
  { id: 'jl2', journal_entry_id: 'je-1', line_no: 2, account_code: '650-0120', debit_sen: 3_899, credit_sen: 0 },
  { id: 'jl3', journal_entry_id: 'je-1', line_no: 3, account_code: '330-0000', debit_sen: 0, credit_sen: 42_884 },
  { id: 'jx1', journal_entry_id: 'je-2', line_no: 1, account_code: '650-0120', debit_sen: 3_899, credit_sen: 0 },
];
const rebuilt = (order: Array<[string, number, number]>): Row[] =>
  order.map(([account_code, debit_sen, credit_sen], i) => ({ journal_entry_id: 'je-1', line_no: i + 1, account_code, debit_sen, credit_sen }));

describe('owner charges carried to a rebuilt entry', () => {
  test('each charged line to the row on its account for its amount, the same line number first', async () => {
    const sb = fakeSb({ journal_entry_lines: LINES.map((l) => ({ ...l })), ledger_owner_charges: [{ line_id: 'jl2', unit_id: 'u-1' }, { line_id: 'jx1', unit_id: 'u-2' }] });
    const same = await carryOwnerCharges(sb, 'je-1', rebuilt([['650-0120', 38_985, 0], ['650-0120', 3_899, 0], ['330-0000', 0, 42_884]]));
    if (!same.ok) throw new Error(same.message);
    expect(same.rows.every((r) => typeof r.id === 'string' && r.id.length === 36)).toBe(true);
    expect(same.moves).toEqual([{ from: 'jl2', to: same.rows[1]!.id }]);
    /* Built in another order: the line is found where it went. */
    const moved = await carryOwnerCharges(sb, 'je-1', rebuilt([['330-0000', 0, 42_884], ['650-0120', 3_899, 0], ['650-0120', 38_985, 0]]));
    if (!moved.ok) throw new Error(moved.message);
    expect(moved.moves).toEqual([{ from: 'jl2', to: moved.rows[1]!.id }]);
  });

  test('a charged line with no row on its account for its amount is refused', async () => {
    const sb = fakeSb({ journal_entry_lines: LINES.map((l) => ({ ...l })), ledger_owner_charges: [{ line_id: 'jl1', unit_id: 'u-1' }] });
    const r = await carryOwnerCharges(sb, 'je-1', rebuilt([['601-0001', 38_985, 0], ['650-0120', 3_899, 0], ['330-0000', 0, 42_884]]));
    expect(r).toEqual({ ok: false, message: expect.stringContaining('Journal line 1, RM 389.85 on 650-0120, has owners charged for it') as unknown });
  });

  test('nothing charged, or before 0440: the rows as they were', async () => {
    const rows = rebuilt([['650-0120', 38_985, 0], ['650-0120', 3_899, 0], ['330-0000', 0, 42_884]]);
    const none = await carryOwnerCharges(fakeSb({ journal_entry_lines: LINES.map((l) => ({ ...l })) }), 'je-1', rows);
    expect(none).toEqual({ ok: true, rows, moves: [] });
    const before = await carryOwnerCharges(fakeSb({ journal_entry_lines: LINES.map((l) => ({ ...l })) }, { ledger_owner_charges: ['line_id'] }), 'je-1', rows);
    expect(before).toEqual({ ok: true, rows, moves: [] });
    const empty = await carryOwnerCharges(fakeSb({ journal_entry_lines: [] }), 'je-9', rows);
    expect(empty).toEqual({ ok: true, rows, moves: [] });
  });
});
