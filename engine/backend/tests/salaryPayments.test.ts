/* Salaries on Receipts and payments (owner, 28 Dec 2026: renovation's by brand and Cleaning's, operation in cost of sales and
   management in expenses, here as on the Profit and loss). Pinned:
     · what is paid of a month's salaries is under the accounts and teams its journal has the pay on: once all it owes is paid,
       each has the month's cost, whichever vouchers paid it, whatever team they name, through a bill or not;
     · Dream Crafter pays its own staff: what it is sent, less what it sent back, is its salaries as far as its pay goes, and
       of the accruals only an amount that names it is for them;
     · the last month with a journal by then is the one, its journals together, with an entry that only moves pay; a journal
       taken back is none, nor is the opening, nor a transfer the bank sent back;
     · a month reads the same alone and in a longer period. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { moneyEntries, moneyInOut, type MoneyInOut } from '../src/conts/money-in-out';
import type { Part } from '../src/conts/money-statement';

const CO = 1;
const team = (id: string, department: string, fixed_key: string | null, name = id): Row =>
  ({ id, company_id: CO, department, name, fixed_key, staff_department_id: null, active: true, sort: 1, reno_review: false });
const TEAMS = [
  team('general', 'rental', 'rental_general'), team('cleaning', 'rental', null, 'Cleaning'), team('maintenance', 'rental', null, 'Maintenance'),
  team('dc', 'supply', 'dreamcrafter'), team('inhouse', 'supply', 'theconts'), team('company', 'shared', 'company'),
];
const account = (account_code: string, account_name: string, section: string, acc_money = false): Row => ({ company_id: CO, account_code, account_name, account_type: 'EXPENSE', section, acc_money, is_active: true, parent_code: null });
const OWED = 'CURRENT LIABILITIES', COGS = 'COST OF GOODS SOLD', EXPENSES = 'EXPENSES';
const ACCOUNTS = [
  account('310-0010', 'BANK', 'CURRENT ASSETS', true), account('400-0000', 'CREDITORS', OWED), account('410-0010', 'OWED SALARIES', OWED), account('410-0020', 'OWED EPF', OWED), account('460-0010', 'LOAN', OWED),
  account('360-0020', 'BETWEEN THE TWO', 'CURRENT ASSETS'),
  account('606-0010', 'OPERATION ONE', COGS), account('606-0020', 'OPERATION TWO', COGS), account('913-S001', 'RUNS ONE', EXPENSES), account('914-S001', 'RUNS TWO', EXPENSES),
  account('670-0030', 'CLEANERS', COGS), account('915-S001', 'RUNS CLEANING', EXPENSES),
  account('901-S001', 'STAFF', EXPENSES), account('902-S001', 'CASUAL', EXPENSES), account('901-M002', 'MANAGEMENT', EXPENSES),
];

let n = 0;
/** An entry: [account, debit (credit when negative), its team]. One with no team is in the department after the colon. */
const entry = (je_no: string, entry_date: string, source_type: string, lines: Array<[string, number, string?]>, over: Row = {}): Row[] => {
  expect(lines.reduce((s, [, sen]) => s + sen, 0), `${je_no} balances`).toBe(0);
  return lines.map(([account_code, sen, tag = 'company']) => ({
    line_id: `l-${String(++n).padStart(4, '0')}`, company_id: CO, je_no, entry_date, source_type, source_doc_no: je_no, account_code, debit_sen: Math.max(sen, 0), credit_sen: Math.max(-sen, 0),
    department: tag.startsWith(':') ? tag.slice(1) : TEAMS.find((t) => t.id === tag)!.department, sub_department_id: tag.startsWith(':') ? null : tag,
    unit_id: null, project_id: null, party_code: null, party_name: null, notes: null, posted: true, reversed: false, reversed_by_je: null, ...over,
  }));
};
/** November's pay: The Conts' 10,000.00, of which 1,900.00 is EPF, and Dream Crafter's 2,000.00, owed to it. */
const NOVEMBER = entry('JV-11', '2026-11-30', 'MANUAL', [
  ['901-S001', 400_000, 'general'], ['670-0030', 90_000, 'cleaning'], ['670-0030', -10_000, 'cleaning'], ['915-S001', 20_000, 'cleaning'],
  ['606-0010', 200_000, 'inhouse'], ['913-S001', 100_000, 'inhouse'], ['901-M002', 200_000],
  ['410-0010', -810_000], ['410-0020', -190_000], ['606-0020', 150_000, 'dc'], ['914-S001', 50_000, 'dc'], ['360-0020', -200_000, 'dc'],
]);
const COST = { '901-S001': 400_000, '670-0030': 80_000, '915-S001': 20_000, '606-0010': 200_000, '913-S001': 100_000, '901-M002': 200_000 };
const paid = (je: string, on: string, ...lines: Array<[string, number, string?]>): Row[] => entry(je, on, 'PV', [...lines, ['310-0010', -lines.reduce((s, [, sen]) => s + sen, 0)]]);
const EPF = paid('PV-9', '2026-12-14', ['410-0020', 190_000]);

const world = (entries: Row[][], over: Record<string, Row[]> = {}) => fakeSb({
  accounts: ACCOUNTS, acc_sub_departments: TEAMS, acc_account_roles: [], v_gl_entries: entries.flat(), acc_autocount_pi_lines: [], payment_vouchers: [], pv_allocations: [], ap_invoice_lines: [], purchase_invoices: [],
  conts_units: [], conts_own_use_units: [], projects: [], ...over,
}, { v_gl_entries: ['gone'] });
const report = (...entries: Row[][]) => moneyInOut(world(entries), CO, '2026-09-01', '2026-12-31');
/** What each account has, a department's or everyone's, money out above zero. */
const spent = (r: MoneyInOut, part?: Part): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const f of r.figures) if (!part || f.part === part) { const code = f.row.split('/').at(-1)!; out[code] = (out[code] ?? 0) - f.sen; }
  return out;
};
const byPart = (r: MoneyInOut) => Object.fromEntries(r.parts.map((p) => [p, spent(r, p)]));
const BY_PART = { rental: { '901-S001': 400_000 }, cleaning: { '670-0030': 80_000, '915-S001': 20_000 }, maintenance: {}, renovation: { '606-0010': 200_000, '913-S001': 100_000 }, company: { '901-M002': 200_000 } };

describe("a month's salaries, all paid", () => {
  test('are what its journal has the pay on, each in the department of its team', async () => {
    const all = [NOVEMBER, paid('PV-1', '2026-12-05', ['410-0010', 810_000]), EPF];
    const r = await report(...all);
    expect(byPart(r)).toEqual(BY_PART);
    // Operation is a cost of sales, before the gross profit; those who run it are with the staff.
    expect(r.rows.filter((x) => x.kind === 'category' || x.kind === 'row').map((x) => x.label)).toEqual([
      'Less: Cost of sales', 'Renovation cost', 'Salaries', '606-0010 · OPERATION ONE', 'Cleaning cost', '670-0030 · CLEANERS',
      'Less: Fixed salary', '901-S001 · STAFF', '913-S001 · RUNS ONE', '915-S001 · RUNS CLEANING', 'Less: Directors and management', '901-M002 · MANAGEMENT',
    ]);
    // An account opens to the vouchers, each with its share.
    expect((await moneyEntries(world(all), CO, '2026-12-01', '2026-12-31', 'renovation', 'cost/renovation/salaries/606-0010')).map((e) => [e.jeNo, e.amountSen])).toEqual([['PV-1', -162_000], ['PV-9', -38_000]]);
  });

  test('whatever team the vouchers name: what one of them paid comes off what the others are for', async () => {
    const own = [paid('PV-1', '2026-12-05', ['410-0010', 90_000, 'cleaning']), paid('PV-2', '2026-12-06', ['410-0010', 220_000, 'inhouse'], ['410-0010', 500_000]), EPF];
    expect(byPart(await report(NOVEMBER, ...own))).toEqual(BY_PART);
    // Maintenance has no pay of its own in the journal, and AutoCount's lines name a department and no team.
    const others = [paid('PV-1', '2026-12-05', ['410-0010', 90_000, 'maintenance']), entry('AC-1', '2026-12-05', 'ACJ', [['410-0010', 300_000, ':supply'], ['410-0010', 420_000, ':rental'], ['310-0010', -720_000]]), EPF];
    expect(byPart(await report(NOVEMBER, ...others))).toEqual(BY_PART);
  });

  test('through a bill: its line on what is owed is read like the voucher’s own', async () => {
    const through = world([NOVEMBER, paid('PV-1', '2026-12-05', ['410-0010', 810_000]), paid('PV-2', '2026-12-14', ['400-0000', 190_000])], {
      payment_vouchers: [{ id: 'v-2', company_id: CO, pv_number: 'PV-2' }],
      pv_allocations: [{ id: 'a-2', company_id: CO, pv_id: 'v-2', pi_id: null, ap_invoice_id: 'B-1', amount_sen: 190_000, applied_sen: 190_000 }],
      ap_invoice_lines: [{ id: 'b-1', company_id: CO, invoice_id: 'B-1', debit_account_code: '410-0020', amount_sen: 190_000, department: 'shared', sub_department_id: 'company', unit_id: null, project_id: null, description: 'EPF' }],
    });
    expect(byPart(await moneyInOut(through, CO, '2026-12-01', '2026-12-31'))).toEqual(BY_PART);
  });

  test('with an entry that only moves pay: it is where that puts it', async () => {
    const moves = entry('JV-12', '2026-11-30', 'MANUAL', [['606-0010', 50_000, 'inhouse'], ['913-S001', -50_000, 'inhouse']]);
    // Another company's staff come on its bill: that is not what these salaries were for.
    const theirs = entry('API-1', '2026-11-30', 'API', [['901-S001', 700_000], ['400-0000', -700_000]]);
    expect(spent(await report(NOVEMBER, moves, theirs, paid('PV-1', '2026-12-05', ['410-0010', 810_000]), EPF))).toEqual({ ...COST, '606-0010': 250_000, '913-S001': 50_000 });
  });
});

describe('Dream Crafter, which is owed its pay and is sent money every month', () => {
  /** Money sent to it, or below zero sent back. */
  const sent = (je: string, on: string, sen: number, tag?: string): Row[] => entry(je, on, sen > 0 ? 'PV' : 'RCT', [['360-0020', sen, tag], ['310-0010', -sen]]);
  const rows = async (...entries: Row[][]): Promise<Record<string, number>> => {
    const out: Record<string, number> = {};
    for (const f of (await report(...entries)).figures) out[f.row] = (out[f.row] ?? 0) - f.sen;
    return out;
  };
  const OPERATION = 'cost/renovation/salaries/606-0020', RUNS = 'salary/914-S001';

  test('what it is sent is its salaries, whatever team the line names, and more than its pay stays between the two', async () => {
    for (const tag of ['company', 'dc', ':supply']) {
      expect(await rows(NOVEMBER, sent('PV-1', '2026-12-04', 200_000, tag))).toEqual({ [OPERATION]: 150_000, [RUNS]: 50_000 });
    }
    expect(await rows(NOVEMBER, sent('PV-1', '2026-12-04', 100_000))).toEqual({ [OPERATION]: 75_000, [RUNS]: 25_000 });
    // Each month by itself: what one had over is no part of the next one's.
    const october = entry('JV-10', '2026-10-31', 'MANUAL', [['606-0020', 60_000, 'dc'], ['914-S001', 40_000, 'dc'], ['360-0020', -100_000, 'dc']]);
    expect(await rows(october, NOVEMBER, sent('PV-1', '2026-11-04', 107_000), sent('PV-2', '2026-12-04', 230_000)))
      .toEqual({ [OPERATION]: 210_000, [RUNS]: 90_000, 'loans-out/360-0020': 37_000 });
  });

  test('less what it sent back in the month, and with what its staff were paid here', async () => {
    const back = sent('OR-1', '2026-12-08', -40_000);
    expect(await rows(NOVEMBER, back, sent('PV-1', '2026-12-04', 200_000), sent('PV-2', '2026-12-15', 10_000))).toEqual({ [OPERATION]: 127_500, [RUNS]: 42_500 });
    expect(await rows(NOVEMBER, sent('PV-1', '2026-12-04', 150_000), back, paid('PV-2', '2026-12-07', ['410-0010', 120_000, 'dc'])))
      .toEqual({ [OPERATION]: 150_000, [RUNS]: 50_000, 'loans-out/360-0020': 30_000 });
  });

  test('what it sent back past what it was sent, and all of it in a month whose journal has no pay of its, stay between the two', async () => {
    expect(await rows(NOVEMBER, sent('OR-1', '2026-12-08', -40_000))).toEqual({ 'loans-in/360-0020': -40_000 });
    const october = entry('JV-10', '2026-10-31', 'MANUAL', [['901-S001', 100_000, 'general'], ['410-0010', -100_000]]);
    expect(await rows(october, sent('PV-1', '2026-11-04', 200_000), sent('OR-1', '2026-11-08', -40_000))).toEqual({ 'loans-out/360-0020': 200_000, 'loans-in/360-0020': -40_000 });
  });

  test('what it paid for the company is no journal of salaries', async () => {
    const forUs = entry('JV-12', '2026-12-01', 'MANUAL', [['901-S001', 5_000], ['360-0020', -5_000]]);
    expect(spent(await report(NOVEMBER, forUs, paid('PV-1', '2026-12-05', ['410-0010', 810_000]), EPF))).toEqual(COST);
  });
});

describe('whose, and which month', () => {
  test('Dream Crafter’s are only what names it, and stay as they are when no journal has its pay', async () => {
    const theirs = paid('PV-1', '2026-12-05', ['410-0010', 200_000, 'dc']);
    expect(spent(await report(NOVEMBER, theirs))).toEqual({ '606-0020': 150_000, '914-S001': 50_000 });
    const one = entry('JV-11', '2026-11-30', 'MANUAL', [['901-S001', 100_000, 'general'], ['410-0010', -100_000]]);
    expect(spent(await report(one, theirs))).toEqual({ '410-0010': 200_000 });
  });

  test("the last month with a journal by then, its journals together; the first where there is none before", async () => {
    const october = entry('JV-10', '2026-10-31', 'ACJ', [['901-S001', 70_000, 'general'], ['410-0010', -70_000]]);
    const casual = entry('JV-10B', '2026-10-31', 'MANUAL', [['902-S001', 30_000, 'cleaning'], ['410-0010', -30_000]]);
    for (const [on, expected] of [['2026-09-07', { '901-S001': 70_000, '902-S001': 30_000 }], ['2026-11-05', { '901-S001': 70_000, '902-S001': 30_000 }], ['2026-12-05', { '901-S001': 40_000, '670-0030': 8_000, '915-S001': 2_000, '606-0010': 20_000, '913-S001': 10_000, '901-M002': 20_000 }]] as const) {
      expect([on, spent(await report(october, casual, NOVEMBER, paid('PV-1', on, ['410-0010', 100_000])))]).toEqual([on, expected]);
    }
  });

  test('a month reads the same alone and in a longer period', async () => {
    const journal = entry('JV-9', '2026-09-30', 'ACJ', [['901-S001', 33_333, 'general'], ['606-0010', 33_333, 'inhouse'], ['901-M002', 33_334], ['410-0010', -100_000]]);
    const both = [journal, paid('PV-1', '2026-09-07', ['410-0010', 10_001]), paid('PV-2', '2026-10-06', ['410-0010', 10_001])];
    const october = async (from: string) => (await moneyInOut(world(both), CO, from, '2026-10-31')).figures.filter((f) => f.month === '2026-10');
    expect(await october('2026-09-01')).toEqual(await october('2026-10-01'));
  });

  test('with no journal to go by they stay on what was owed: one taken back is none, nor is the opening', async () => {
    const opening = [...entry('OP', '2026-08-31', 'OPENING', [['901-S001', 5_000], ['410-0010', -5_000]]), ...entry('OP-2', '2026-08-31', 'OPENING_SALARIES', [['902-S001', 3_000, 'cleaning'], ['410-0010', -3_000, 'cleaning']])];
    const undone = NOVEMBER.map((l) => ({ ...l, reversed: true, reversed_by_je: 'x' }));
    expect(spent(await report(opening, undone, paid('PV-1', '2026-12-05', ['410-0010', 5_000], ['460-0010', 700])))).toEqual({ '410-0010': 5_000, '460-0010': 700 });
  });

  test('a transfer the bank sent back is taken off where it was, and is no journal', async () => {
    const back = entry('RCT-1', '2026-12-08', 'RCT', [['310-0010', 81_000], ['410-0010', -81_000]]);
    const again = paid('PV-2', '2026-12-09', ['410-0010', 81_000]);
    expect(spent(await report(NOVEMBER, paid('PV-1', '2026-12-05', ['410-0010', 810_000]), back, again, EPF))).toEqual(COST);
    // The same when it was sent back before the period.
    expect(spent(await moneyInOut(world([NOVEMBER, back, again]), CO, '2026-12-09', '2026-12-31'))).toEqual({ '901-S001': 32_400, '670-0030': 6_480, '915-S001': 1_620, '606-0010': 16_200, '913-S001': 8_100, '901-M002': 16_200 });
  });

  test('a journal that cannot be read is said, never left on what was owed', async () => {
    const sb = world([NOVEMBER, paid('PV-1', '2026-12-05', ['410-0010', 810_000])]);
    const from = sb.from.bind(sb);
    /* The read of the journals, which asks for no words. */
    sb.from = ((table: string) => {
      const q = from(table), select = q.select.bind(q);
      q.select = ((cols: string) => select(table === 'v_gl_entries' && !cols.includes('notes') ? 'gone' : cols)) as typeof q.select;
      return q;
    }) as typeof sb.from;
    await expect(moneyInOut(sb, CO, '2026-12-01', '2026-12-31')).rejects.toThrow(/^salary journals: /);
  });
});
