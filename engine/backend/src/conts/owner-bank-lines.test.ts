/* Owners paid on one voucher, against the bank's line for each unit (chew, 21 Dec 2026: "合成一张"). Pinned:
     · the bank's words pay a unit: its number, then the bill's kind and month, however the bank or finance spaced them,
       and only when the number itself is not there, as a person may have typed it;
     · a voucher is matched when every unit on it has a line of its money, and to all of them at once, whatever the days
       and on whichever of the account's files; nothing of it when one is short, and `left` names what is;
     · two units of one number in two buildings, or two listings of one unit, for the same money: as many lines as units;
     · where another building has a unit of that number, the words must name the voucher's building, not the other;
     · only vouchers in the ledger, on this account, no line is matched to yet; only open lines of money out;
     · a line matched by hand meanwhile keeps its match, and none of the voucher is matched then;
     · one the database refuses is left as it was, and the others go on. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { applyOwnersPayments, planOwnersLines, saysPaid, type BankLine, type PaidVoucher } from './owner-bank-lines';

const voucher = (units: Array<[number: string, amountSen: number]>, over: Partial<PaidVoucher> = {}): PaidVoucher => ({
  jeNo: 'JE-TEST-1', pvNumber: 'PV-TEST-1', ref: 'PS NOV26', units: units.map(([number, amountSen]) => ({ name: `Maple ${number}`, building: 'Maple', number, amountSen })), ...over,
});
const line = (id: number, amountSen: number, text: string): BankLine => ({ id, amountSen, text });
const ids = (out: ReturnType<typeof planOwnersLines>) => out.matches.map((m) => [m.jeNo, m.lines.map((l) => l.id)]);

describe("the bank's words for a unit", () => {
  const paid = (text: string, unit = 'Z 12 03', marks: string[] = [], ref = 'PS NOV26') => saysPaid(text, unit, marks, ref);

  test('its number, then what the money pays, however spaced', () => {
    for (const text of ['MAPLE Z1203 PS NOV26', 'Fund Trf MAPLE Z-12-03 PS NOV 2026 TEST PAYEE', 'z1203 ps nov26']) expect(paid(text)).toBe(true);
    expect(paid('MAPLE Z1203 LT NOV26')).toBe(false);
    expect(paid('MAPLE Z1203 PS OCT26')).toBe(false);
    expect(paid('MAPLE Z1203 PS NOV261')).toBe(false);
    expect(paid('MAPLE ZZ1203 PS NOV26')).toBe(false);
    expect(paid('MAPLE Z1203A PS NOV26')).toBe(false);
    expect(paid('MAPLE Z1203')).toBe(false);
  });

  test("a second listing's mark may be there or not, but not another's", () => {
    expect(paid('MAPLE Z1203B PS NOV26', 'Z 12 03', ['B'])).toBe(true);
    expect(paid('MAPLE Z1203 PS NOV26', 'Z 12 03', ['B'])).toBe(true);
    expect(paid('MAPLE Z1203A PS NOV26', 'Z 12 03', ['B'])).toBe(false);
  });
});

describe('a number typed by hand', () => {
  const paid = (text: string, unit: string) => saysPaid(text, unit, [], 'PS NOV26', true);

  test("its zeros and the block's letter may be there or not", () => {
    for (const [text, unit] of [['MAPLE 1503A PS NOV26', '15 3A'], ['MAPLE 0411 PS NOV26', 'Z04 11'], ['MAPLE Z411 PS NOV26', 'Z04 11'], ['MAPLE Z1203 PS NOV26', 'Z 12 03']] as const) expect(paid(text, unit)).toBe(true);
    expect(saysPaid('MAPLE 1503A PS NOV26', '15 3A', [], 'PS NOV26')).toBe(false);
    for (const [text, unit] of [['MAPLE Y0411 PS NOV26', 'Z04 11'], ['MAPLE 1503 PS NOV26', '15 3A'], ['MAPLE 0412 PS NOV26', 'Z04 11'], ['MAPLE 0411 LT NOV26', 'Z04 11']] as const) expect(paid(text, unit)).toBe(false);
  });
});

describe('which lines a voucher is', () => {
  test('every unit found by its words and its money: all of them, one group', () => {
    const out = planOwnersLines([voucher([['Z-12-03', 71_100], ['Z-14-05', 8_200]])], [
      line(1, -8_200, 'MAPLE Z1405 PS NOV26'), line(2, -71_100, 'MAPLE Z1203 PS NOV26'), line(3, -71_100, 'MAPLE Z1203 PS OCT26'), line(4, -900, 'SOMETHING ELSE'),
    ]);
    expect(ids(out)).toEqual([['JE-TEST-1', [2, 1]]]);
    expect(out.left).toEqual([]);
  });

  test('one typed by hand is found by what is left, never before a line that has the number right', () => {
    const out = planOwnersLines([voucher([['Z04-11', 71_100], ['Y04-11', 71_100]])], [line(1, -71_100, 'MAPLE 0411 PS NOV26'), line(2, -71_100, 'MAPLE Z0411 PS NOV26')]);
    expect(ids(out)).toEqual([['JE-TEST-1', [2, 1]]]);
  });

  test('one short, or for other money: none of it, and what is short is said', () => {
    const out = planOwnersLines([voucher([['Z-12-03', 71_100], ['Z-14-05', 8_200], ['Z-15-07', 9_300]])], [line(1, -71_100, 'MAPLE Z1203 PS NOV26'), line(2, -8_300, 'MAPLE Z1405 PS NOV26')]);
    expect(out.matches).toEqual([]);
    expect(out.left).toEqual(['PV-TEST-1 pays 3 units and the bank shows 1 of them, so it is not matched yet. Not found for PS NOV26: Maple Z-14-05 (RM 82.00), Maple Z-15-07 (RM 93.00).']);
  });

  test('a unit the bank shows twice is not told which: none of it', () => {
    const out = planOwnersLines([voucher([['Z-12-03', 71_100], ['Z-14-05', 8_200]])], [line(1, -71_100, 'MAPLE Z1203 PS NOV26'), line(2, -71_100, 'MAPLE Z1203 PS NOV26'), line(3, -8_200, 'MAPLE Z1405 PS NOV26')]);
    expect([out.matches, out.left.length]).toEqual([[], 1]);
  });

  test('none of its units on the bank yet: nothing to say', () => {
    expect(planOwnersLines([voucher([['Z-12-03', 71_100]])], [line(1, -71_100, 'MAPLE Z1203 PS OCT26')])).toEqual({ matches: [], left: [] });
  });

  test('one number in two buildings, or two listings, for the same money: as many lines as units', () => {
    const lines = [line(1, -71_100, 'MAPLE Z1203 PS NOV26'), line(2, -71_100, 'CEDAR Z1203 PS NOV26')];
    expect(ids(planOwnersLines([voucher([['Z-12-03', 71_100], ['Z-12-03', 71_100]])], lines))).toEqual([['JE-TEST-1', [1, 2]]]);
    expect(ids(planOwnersLines([voucher([['Z-12-03 (A)', 71_100], ['Z-12-03 (B)', 71_100]])], lines))).toEqual([['JE-TEST-1', [1, 2]]]);
    expect(planOwnersLines([voucher([['Z-12-03', 71_100]])], lines).matches).toEqual([]);
  });

  test("another building has a unit of that number: only words that name the voucher's own building", () => {
    const known = [{ building: 'Maple Court', number: 'Z-12-03' }, { building: 'Cedar Hill', number: 'Z12-03' }, { building: 'Cedar Hill', number: 'Z-14-05' }];
    const maple = { ...voucher([['Z-12-03', 71_100]]), units: [{ name: 'Maple Court Z-12-03', building: 'Maple Court', number: 'Z-12-03', amountSen: 71_100 }] };
    const plan = (...texts: string[]) => planOwnersLines([maple], texts.map((text, i) => line(i + 1, -71_100, text)), known);
    for (const text of ['CEDAR Z1203 PS NOV26', 'Z1203 PS NOV26', 'CEDAR HILL MAPLE Z1203 PS NOV26']) expect(plan(text).matches).toEqual([]);
    expect(ids(plan('MAPLE Z1203 PS NOV26'))).toEqual([['JE-TEST-1', [1]]]);
    expect(ids(plan('CEDAR Z1203 PS NOV26', 'MAPLE COURT Z1203 PS NOV26'))).toEqual([['JE-TEST-1', [2]]]);
    // No other unit of the number: the building may be left out.
    expect(ids(planOwnersLines([voucher([['Z-15-07', 9_300]])], [line(1, -9_300, 'Z1507 PS NOV26')], known))).toEqual([['JE-TEST-1', [1]]]);
    // Both on the one voucher: a line each.
    const both = { ...maple, units: [...maple.units, { name: 'Cedar Hill Z12-03', building: 'Cedar Hill', number: 'Z-12-03', amountSen: 71_100 }] };
    expect(ids(planOwnersLines([both], [line(1, -71_100, 'CEDAR Z1203 PS NOV26'), line(2, -71_100, 'MAPLE Z1203 PS NOV26')], known))).toEqual([['JE-TEST-1', [1, 2]]]);
  });

  test('two vouchers of the month, a line for each', () => {
    const out = planOwnersLines([voucher([['Z-12-03', 71_100]]), voucher([['Z-14-05', 8_200]], { jeNo: 'JE-TEST-2', pvNumber: 'PV-TEST-2' })],
      [line(1, -8_200, 'MAPLE Z1405 PS NOV26'), line(2, -71_100, 'MAPLE Z1203 PS NOV26')]);
    expect(ids(out)).toEqual([['JE-TEST-1', [2]], ['JE-TEST-2', [1]]]);
  });

  test('a unit the system does not hold is never found', () => {
    expect(planOwnersLines([voucher([['', 71_100]])], [line(1, -71_100, 'PS NOV26')]).matches).toEqual([]);
  });
});

describe('matching them', () => {
  const CO = 1, BANK = '310-0010';
  const pv = (n: number, over: Row = {}): Row => ({ id: `pv-${n}`, company_id: CO, pv_number: `PV-TEST-${n}`, status: 'POSTED', credit_account_code: BANK, owner_month: '2026-11', owner_kind: 'PS', ...over });
  const pvLine = (n: number, pvId: string, unitId: string, amountSen: number): Row => ({ id: `l-${n}`, company_id: CO, pv_id: pvId, unit_id: unitId, amount_sen: amountSen });
  const entry = (n: number, doc: string, over: Row = {}): Row => ({ line_id: n, company_id: CO, account_code: BANK, je_no: `JE-TEST-${n}`, source_type: 'PV', source_doc_no: doc, reversed: false, reversed_by_je: null, ...over });
  const bank = (id: number, amountSen: number, reference: string, over: Row = {}): Row => ({ id, statement_id: 7, company_id: CO, booked_on: '2026-12-09', description: 'Fund Trf', reference, amount_sen: amountSen, kind: 'OTHER', state: 'OPEN', posted_je_no: null, ...over });
  const world = (over: Record<string, Row[]> = {}) => publicTablesOnly(fakeSb({
    payment_vouchers: [pv(1), pv(2, { owner_month: null, owner_kind: null })],
    payment_voucher_lines: [pvLine(1, 'pv-1', 'unit-a', 71_100), pvLine(2, 'pv-1', 'unit-b', 8_200), pvLine(3, 'pv-2', 'unit-a', 500)],
    v_gl_entries: [entry(1, 'PV-TEST-1'), entry(2, 'PV-TEST-2')],
    acc_bank_statements: [{ id: 7, company_id: CO, account_code: BANK }, { id: 8, company_id: CO, account_code: BANK }, { id: 9, company_id: CO, account_code: '310-0020' }],
    acc_bank_statement_lines: [
      bank(1, -71_100, 'MAPLE Z1203 PS NOV26'), bank(2, -8_200, 'MAPLE Z1405 PS NOV26', { statement_id: 8, booked_on: '2026-12-10' }), bank(3, -500, 'MAPLE Z1203 PS NOV26'),
    ],
    acc_bank_statement_matches: [],
    conts_units: [{ id: 'unit-a', building: 'Maple', unit_number: 'Z-12-03', unit_code: null }, { id: 'unit-b', building: 'Maple', unit_number: 'Z-14-05', unit_code: null }],
    ...over,
  }), ['conts_units']);
  type World = ReturnType<typeof world>;
  const run = (sb: World) => applyOwnersPayments(sb, CO, { id: 7, account_code: BANK });
  const NOTHING = { ok: true, matched: 0, here: 0, jeNos: [], left: [] };
  const states = (sb: World) => sb.tables.acc_bank_statement_lines!.map((l) => [l.id, l.state, l.posted_je_no]);

  test('both lines are the one entry, one of them on another file; again does nothing', async () => {
    const sb = world();
    expect(await run(sb)).toEqual({ ok: true, matched: 2, here: 1, jeNos: ['JE-TEST-1'], left: [] });
    expect(states(sb)).toEqual([[1, 'POSTED', 'JE-TEST-1'], [2, 'POSTED', 'JE-TEST-1'], [3, 'OPEN', null]]);
    expect(sb.tables.acc_bank_statement_matches!.map((m) => [m.bank_line_id, m.je_no, m.amount_sen, m.match_reason, m.company_id]))
      .toEqual([[1, 'JE-TEST-1', -71_100, 'owners', CO], [2, 'JE-TEST-1', -8_200, 'owners', CO]]);
    expect(await run(sb)).toEqual(NOTHING);
    expect(sb.tables.acc_bank_statement_matches).toHaveLength(2);
  });

  test('a line already matched, set aside, on another account or of a card payout is not one of them', async () => {
    for (const over of [{ state: 'POSTED', posted_je_no: 'JE-X' }, { state: 'IGNORED' }, { statement_id: 9 }, { kind: 'PAYOUT' }]) {
      const sb = world({ acc_bank_statement_lines: [bank(1, -71_100, 'MAPLE Z1203 PS NOV26'), bank(2, -8_200, 'MAPLE Z1405 PS NOV26', over)] });
      expect(await run(sb)).toMatchObject({ ok: true, matched: 0, jeNos: [], left: [expect.stringContaining('Maple Z-14-05')] });
      expect(sb.tables.acc_bank_statement_matches).toEqual([]);
    }
  });

  test('one the database refuses is left as it was and said; the others go on', async () => {
    const refused = { error: { message: 'not today' } };
    for (const verb of ['insert', 'update'] as const) {
      const sb = world();
      sb.tables.payment_vouchers!.push(pv(3, { owner_kind: 'LT' }));
      sb.tables.payment_voucher_lines!.push(pvLine(4, 'pv-3', 'unit-b', 9_300));
      sb.tables.v_gl_entries!.push(entry(3, 'PV-TEST-3'));
      sb.tables.acc_bank_statement_lines!.push(bank(4, -9_300, 'MAPLE Z1405 LT DEC26'));
      const client = { ...sb, from: (table: string) => {
        const q = sb.from(table);
        const write = (body: Row | Row[]) => ((Array.isArray(body) ? body[0]?.je_no : body.posted_je_no) !== 'JE-TEST-1' ? q[verb](body)
          : verb === 'insert' ? Promise.resolve(refused) : { in: () => ({ eq: () => ({ eq: () => ({ select: () => Promise.resolve(refused) }) }) }) });
        return { ...q, [verb]: write };
      } };
      expect(await applyOwnersPayments(client, CO, { id: 7, account_code: BANK })).toEqual({ ok: true, matched: 1, here: 1, jeNos: ['JE-TEST-3'], left: ['PV-TEST-1: every unit is on the bank, but it was not matched (not today).'] });
      expect(states(sb)).toEqual([[1, 'OPEN', null], [2, 'OPEN', null], [3, 'OPEN', null], [4, 'POSTED', 'JE-TEST-3']]);
      expect(sb.tables.acc_bank_statement_matches!.map((m) => m.je_no)).toEqual(['JE-TEST-3']);
    }
  });

  test('a line matched by hand after it was read keeps its match, and the voucher waits', async () => {
    const sb = world();
    const client = { ...sb, from: (table: string) => {
      const q = sb.from(table);
      return { ...q, insert: (body: Row | Row[]) => {
        if (table === 'acc_bank_statement_matches') Object.assign(sb.tables.acc_bank_statement_lines![1]!, { state: 'POSTED', posted_je_no: 'JE-X' });
        return q.insert(body);
      } };
    } };
    expect(await applyOwnersPayments(client, CO, { id: 7, account_code: BANK })).toMatchObject({ ok: true, matched: 0, jeNos: [], left: [expect.stringContaining('matched to something else just now')] });
    expect(states(sb)).toEqual([[1, 'OPEN', null], [2, 'POSTED', 'JE-X'], [3, 'OPEN', null]]);
    expect(sb.tables.acc_bank_statement_matches).toEqual([]);
  });

  test('a voucher not in the ledger, taken back, paid from another bank, or already matched waits for nothing', async () => {
    const cases: Array<Record<string, Row[]>> = [
      { payment_vouchers: [pv(1, { status: 'DRAFT' })] }, { payment_vouchers: [pv(1, { credit_account_code: '310-0020' })] },
      { v_gl_entries: [entry(1, 'PV-TEST-1', { reversed: true, reversed_by_je: 'JE-TEST-9' })] },
      { acc_bank_statement_matches: [{ id: 1, bank_line_id: 99, company_id: CO, je_no: 'JE-TEST-1', amount_sen: -79_300, match_reason: 'manual' }] },
    ];
    for (const over of cases) {
      const sb = world(over);
      expect(await run(sb)).toEqual(NOTHING);
      expect(states(sb).map((s) => s[1])).toEqual(['OPEN', 'OPEN', 'OPEN']);
    }
  });
});
