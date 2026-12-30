/* Receipts and payments: money in less money out (owner, 28 Dec 2026). Pinned:
     · an entry is a receipt or a payment by what it did to the bank and cash accounts together; a move between them is
       neither, whatever else is on the entry;
     · its other lines are at their own amounts, money out below zero, so opening + receipts − payments = the ledger's
       closing;
     · a supplier's voucher reads as what its bills were for, in their departments; a part payment in proportion to the
       sen; what has no bill yet, or a bill whose lines are not here, is said as that, under its department's costs;
     · AutoCount's payments name no bill: they read through the supplier's bills by their amounts, in the payment's own
       department, unless AutoCount had the bill as the Cleaning team's; a bill older than the ledger through its lines there;
     · the rows are under the owner's own headings, with the running totals between them; each account is in one place, loans
       and deposits by which way the money went;
     · rent kept for the owner of a unit we only manage is a group of its own; rent that waits for its month is beside the
       rent;
     · the departments add up to the whole; drafts, reversal pairs and other companies are not here;
     · a bill's line for a unit a renovation team uses is Renovation's, as the bill's own entry has it;
     · a row's money goes by the customer or supplier and, under them, the unit or project, or by the unit or project alone,
       else by whom it went to, the words on it or its document; an identity number after a name is left out;
     · Rental's own statement has the same money in the categories of its Profit and loss, each figure with the contract type
       its unit was on that month, and is there without the types when Property OS cannot give them;
     · each of Renovation's figures says its brand, by its team; a customer's or a supplier's line of no team by its project,
       AutoCount's own project, the customer's account or its unit; anything else is Dream Crafter's, as on the Profit and loss;
     · an account's own lines add up to its figure, name by name, each with the bank or cash account it moved; both are read
       with the statements' key. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { moneyEntries, moneyEntriesHandler, moneyInOut, moneyInOutHandler, movesOf, type MoneyInOut, type Side } from '../src/conts/money-in-out';
import type { Part } from '../src/conts/money-statement';
import type { UnitPlace } from '../src/conts/pnl-rental-split';

const CO = 1;
const CLEANING = 'sub-cleaning', MAINTENANCE = 'sub-maintenance';
const sub = (id: string, name: string, sort: number, over: Row = {}): Row => ({ id, company_id: CO, department: 'rental', name, fixed_key: null, staff_department_id: null, active: true, sort, reno_review: false, ...over });
const SUBS = [sub('sub-general', 'Rental (general)', 0, { fixed_key: 'rental_general' }), sub(CLEANING, 'Cleaning', 1), sub(MAINTENANCE, 'Maintenance', 2)];
const account = (account_code: string, account_name: string, account_type: string, section: string, over: Row = {}): Row => ({ company_id: CO, account_code, account_name, account_type, section, acc_money: false, is_active: true, parent_code: null, ...over });
const ASSET = ['ASSET', 'CURRENT ASSETS'] as const, OWED = ['LIABILITY', 'CURRENT LIABILITIES'] as const;
const ACCOUNTS: Row[] = [
  account('310-0010', 'BANK ONE', ...ASSET, { acc_money: true }), account('310-0020', 'BANK TWO', ...ASSET, { acc_money: true }),
  account('315-0010', 'PETTY CASH', ...ASSET, { acc_money: true, is_active: false }), account('310-0090', 'BANK NEVER USED', ...ASSET, { acc_money: true }),
  account('301-0000', 'CUSTOMERS', ...ASSET), account('326-0000', 'CARD CLEARING', ...ASSET), account('330-0001', 'DEPOSITS PAID', ...ASSET), account('200-0001', 'FURNITURE', 'ASSET', 'FIXED ASSETS'),
  account('390-0001', 'ODD ONE', ...ASSET), account('360-0001', 'SISTER COMPANY', ...ASSET),
  account('400-0000', 'TRADE CREDITORS', ...OWED), account('405-0000', 'OTHER CREDITORS', ...OWED), account('405-0001', 'OWING TO SISTER COMPANY', ...OWED),
  account('410-0010', 'ACCRUED SALARIES', ...OWED), account('420-0010', 'ACCRUED ELECTRICITY', ...OWED), account('460-0010', 'BANK LOAN', ...OWED), account('491-0001', 'TAX', ...OWED),
  account('550-0010', 'STAYS', 'INCOME', 'SALES'), account('801-0001', 'PARKING', 'INCOME', 'OTHER INCOMES'), account('999-0001', 'SUNDRIES', 'EXPENSE', 'EXPENSES'),
  account('670-0010', 'CLEANING COSTS', 'EXPENSE', 'COST OF GOODS SOLD'), account('601-0010', 'TILES', 'EXPENSE', 'COST OF GOODS SOLD'),
  account('900-W002', 'SOFTWARE', 'EXPENSE', 'EXPENSES'), account('900-B001', 'CARD CHARGES', 'EXPENSE', 'EXPENSES'),
];

let n = 0;
/** An entry: [account, debit (credit when negative), what else is on the line]. */
const entry = (je_no: string, entry_date: string, source: string, lines: Array<[string, number, Row?]>, over: Row = {}): Row[] => {
  expect(lines.reduce((s, [, sen]) => s + sen, 0), `${je_no} balances`).toBe(0);
  const [source_type, source_doc_no = null] = source.split(' ');
  return lines.map(([account_code, sen, more]) => ({
    line_id: `l-${String(++n).padStart(4, '0')}`, company_id: CO, je_no, entry_date, source_type, source_doc_no, account_code,
    debit_sen: Math.max(sen, 0), credit_sen: Math.max(-sen, 0), department: 'supply', sub_department_id: null, unit_id: null, project_id: null, party_name: null, notes: null,
    posted: true, reversed: false, reversed_by_je: null, ...over, ...more,
  }));
};
const RENTAL = { department: 'rental' }, SHARED = { department: 'shared' }, CLEAN = { department: 'rental', sub_department_id: CLEANING };
const UNIT_1 = { unit_id: 'u-1' }, UNIT_2 = { unit_id: 'u-2' }, PROJECT = { project_id: 7 };

const LINES: Row[] = [
  // Before the period: 10,000.00 and 500.00 in hand; a card payment the bank has not received.
  ...entry('JE-01', '2026-10-31', 'OPENING', [['310-0010', 1_000_000], ['315-0010', 50_000], ['460-0010', -1_050_000]]),
  ...entry('JE-02', '2026-10-31', 'SOPAY pay-1', [['326-0000', 20_000], ['301-0000', -20_000]]),
  // A customer pays 3,000.00; a payout for stays comes in less the 90.00 taken off.
  ...entry('JE-03', '2026-11-02', 'SOPAY pay-2', [['310-0010', 300_000], ['301-0000', -300_000, { party_name: 'MR ONE' }]]),
  ...entry('JE-04', '2026-11-03', 'ABNB P-1', [['310-0010', 191_000], ['900-B001', 9_000, { ...RENTAL, notes: 'Fee' }], ['550-0010', -200_000, { ...RENTAL, ...UNIT_1, notes: 'Stays of the week' }]]),
  // Moves between the company's own accounts, one with a 1.00 charge on it: only the charge left the company.
  ...entry('JE-05', '2026-11-04', 'MANUAL', [['315-0010', 30_000], ['310-0010', -30_000]]),
  ...entry('JE-06', '2026-11-05', 'MANUAL', [['310-0020', 100_000], ['900-B001', 100, SHARED], ['310-0010', -100_100]]),
  // Money lent, a deposit given, wages, tax, a table bought, and a cost paid back.
  ...entry('JE-07', '2026-11-06', 'RCT R-1', [['310-0020', 5_000_000], ['460-0010', -5_000_000, SHARED]]),
  ...entry('JE-08', '2026-11-07', 'PV PV-1', [['330-0001', 40_000, RENTAL], ['410-0010', 700_000, SHARED], ['491-0001', 5_000, SHARED], ['200-0001', 25_000, SHARED], ['310-0010', -770_000, { party_name: 'STAFF' }]]),
  ...entry('JE-09', '2026-11-08', 'RCT R-2', [['310-0010', 2_500], ['420-0010', -2_500, RENTAL]]),
  // Rent passed on: income going out. An account the chart files nowhere else.
  ...entry('JE-10', '2026-11-09', 'PV PV-2', [['550-0010', 60_000, { ...RENTAL, ...UNIT_2 }], ['390-0001', 1_000], ['310-0010', -61_000]]),
  // Petty cash spent by the Cleaning team.
  ...entry('JE-11', '2026-11-10', 'CLM C-1', [['670-0010', 12_345, CLEAN], ['315-0010', -12_345]]),
  // Suppliers: PV-3 pays bill B-1 whole and 100.00 of B-2; PV-4 pays 50.00 with no bill and purchase invoice PI-1; PV-5 a
  // bill whose lines are not here; PV-7 what AutoCount left of its PI-0099; AutoCount's payment to a supplier it had no bill
  // of, which says whom it paid in the words of its bank line.
  ...entry('JE-12', '2026-11-11', 'PV PV-3', [['405-0000', 70_000, { ...RENTAL, party_name: 'SUPPLIER ONE' }], ['310-0010', -70_000]]),
  ...entry('JE-13', '2026-12-01', 'PV PV-4', [['400-0000', 35_000, { party_name: 'SUPPLIER TWO', notes: 'Tiles' }], ['310-0010', -35_000]]),
  ...entry('JE-14', '2026-12-02', 'PV PV-5', [['400-0000', 8_000], ['310-0010', -8_000]]),
  ...entry('JE-15', '2026-12-03', 'ACJ AC-1', [['400-0000', 9_000, { ...RENTAL, ...UNIT_1, notes: 'BANK ONE' }], ['310-0010', -9_000, { notes: 'Supplier  Two. (000101-14-0000)' }]]),
  // The sister company lends and is paid back; the card payment reaches the bank less its charge.
  ...entry('JE-16', '2026-12-04', 'RCT R-3', [['310-0010', 20_000], ['405-0001', -20_000, SHARED]]),
  ...entry('JE-17', '2026-12-05', 'PV PV-6', [['360-0001', 15_000, SHARED], ['310-0010', -15_000]]),
  ...entry('JE-18', '2026-12-06', 'SETTLE S-1', [['310-0010', 19_800], ['900-B001', 200], ['326-0000', -20_000]]),
  ...entry('JE-19', '2026-12-07', 'SOPAY pay-3', [['326-0000', 7_700], ['301-0000', -7_700]]),
  ...entry('JE-22', '2026-12-08', 'PV PV-7', [['400-0000', 15_000], ['310-0010', -15_000]]),
  // The purchase invoices' own lines, from before the period: PI-1, and one AutoCount has as PI-0099, half of it paid
  // there. They moved no money.
  ...entry('JE-20', '2026-10-20', 'PI PI-1', [['601-0010', 25_000], ['900-W002', 5_000], ['400-0000', -30_000]]),
  ...entry('JE-21', '2026-10-21', 'ACJ PI-0099', [['601-0010', 30_000], ['900-W002', 2_000], ['601-0010', -2_000, { notes: 'Discount' }], ['400-0000', -30_000]]),
  // Not here: a draft, a reversal pair, another company, after the period.
  ...entry('JE-90', '2026-11-12', 'PV PV-90', [['900-W002', 1], ['310-0010', -1]], { posted: false }),
  ...entry('JE-91', '2026-11-12', 'PV PV-91', [['900-W002', 2], ['310-0010', -2]], { reversed: true, reversed_by_je: 'x' }),
  ...entry('JE-92', '2026-11-13', 'PV_REVERSAL PV-91', [['310-0010', 2], ['900-W002', -2]], { reversed_by_je: 'y' }),
  ...entry('JE-93', '2026-11-12', 'PV PV-93', [['900-W002', 4], ['310-0010', -4]], { company_id: 2 }),
  ...entry('JE-94', '2027-01-01', 'PV PV-94', [['900-W002', 8], ['310-0010', -8]]),
];
const bill = (invoice_id: string, line_no: number, debit_account_code: string, amount_sen: number, over: Row = {}): Row => ({ id: `${invoice_id}-${line_no}`, company_id: CO, invoice_id, debit_account_code, amount_sen, department: 'rental', sub_department_id: null, unit_id: null, project_id: null, description: null, ...over });
const paid = (pv_id: string, over: Row): Row => ({ id: `${pv_id}-${String(over.ap_invoice_id ?? over.pi_id)}`, company_id: CO, pv_id, pi_id: null, ap_invoice_id: null, applied_sen: null, from_advance: false, ...over });
const TABLES: Record<string, Row[]> = {
  accounts: ACCOUNTS, acc_sub_departments: SUBS, acc_account_roles: [], acc_autocount_pi_lines: [], v_gl_entries: LINES,
  payment_vouchers: ['PV-3', 'PV-4', 'PV-5', 'PV-7'].map((pv_number) => ({ id: `id-${pv_number}`, pv_number, company_id: CO })),
  pv_allocations: [
    paid('id-PV-3', { ap_invoice_id: 'B-1', amount_sen: 60_000, applied_sen: 60_000 }), paid('id-PV-3', { ap_invoice_id: 'B-2', amount_sen: 10_000, applied_sen: 10_000 }),
    paid('id-PV-4', { pi_id: 'pi-1', amount_sen: 30_000 }), paid('id-PV-5', { ap_invoice_id: 'B-3', amount_sen: 8_000, applied_sen: 8_000 }),
    paid('id-PV-7', { pi_id: 'pi-2', amount_sen: 15_000, applied_sen: 15_000 }),
  ],
  conts_units: [{ id: 'u-1', building: 'TOWER', unit_code: 'A-1', unit_number: null }, { id: 'u-2', building: 'TOWER', unit_code: null, unit_number: 'A-2' }],
  projects: [{ id: 7, company_id: CO, code: 'P-7', name: 'HOUSE SEVEN', building: 'HOUSE ' }],
  // B-1 is for two teams. B-2 is 300.00: 100.00 of it is a third of each line, 33.33 over three, the last sen on the largest.
  ap_invoice_lines: [
    bill('B-1', 1, '900-W002', 40_000, UNIT_2), bill('B-1', 2, '670-0010', 20_000, { sub_department_id: CLEANING, description: 'Mops' }),
    bill('B-2', 1, '670-0010', 10_000, { sub_department_id: MAINTENANCE }), bill('B-2', 2, '601-0010', 10_001, { department: 'supply', ...PROJECT }), bill('B-2', 3, '900-W002', 9_999, { department: 'shared' }),
  ],
  // A customer's payment by its receipt and its order, as people know it.
  mfg_sales_order_payments: [{ id: 'pay-2', company_id: CO, so_doc_no: 'SO-7', converted_from_so_doc_no: null }], acc_official_receipts: [{ payment_id: 'pay-2', or_number: 'OR-7', company_id: CO }],
  mfg_sales_orders: [{ doc_no: 'SO-7', debtor_name: 'MR ONE', company_id: CO }],
  purchase_invoices: [{ id: 'pi-1', company_id: CO, invoice_number: 'PI-1', autocount_pi_no: null }, { id: 'pi-2', company_id: CO, invoice_number: 'THEIR-7', autocount_pi_no: 'PI-0099' }],
};
const world = (over: Partial<typeof TABLES> = {}, missing: Record<string, string[]> = {}) => fakeSb({ ...TABLES, ...over } as Record<string, Row[]>, missing);
const report = (sb = world(), from = '2026-11-01', to = '2026-12-31') => moneyInOut(sb, CO, from, to);

/** The rows' figures over the period, a department's or every one's, as { row id: sen }. */
const figures = (r: MoneyInOut, part?: Part, month?: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const f of r.figures) if ((!part || f.part === part) && (!month || f.month === month)) out[f.row] = (out[f.row] ?? 0) + f.sen;
  return out;
};
/** What came in and what went out, each above zero. */
const sides = (r: MoneyInOut, part?: Part, month?: string): Record<Side, number> => {
  const of = (side: Side): number => r.figures.reduce((sum, f) => (f.side === side && (!part || f.part === part) && (!month || f.month === month) ? sum + f.sen : sum), 0);
  return { in: of('in'), out: -of('out') };
};
const labels = (r: MoneyInOut): string[] => r.rows.map((x) => `${'  '.repeat(Math.max(x.depth - 1, 0))}${x.kind === 'total' ? '= ' : ''}${x.label}`);
/** The names a row's money goes by, one under the other. */
const names = (r: MoneyInOut, row: string, month?: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const f of r.figures) if (f.row === row && (!month || f.month === month)) out[f.names.join(' > ')] = (out[f.names.join(' > ')] ?? 0) + f.sen;
  return out;
};
const STAYS = 'revenue/airbnb/550-0010', CUSTOMERS = 'revenue/renovation/301-0000', MOPS = 'cost/cleaning/670-0010', TILES = 'cost/renovation/fixture/601-0010', SOFTWARE = 'running/office/900-W002';
const ledgerBalance = (upTo: string): number => LINES
  .filter((l) => l.company_id === CO && l.posted && !l.reversed && !l.reversed_by_je && l.entry_date <= upTo && ACCOUNTS.find((a) => a.account_code === l.account_code)!.acc_money)
  .reduce((s, l) => s + l.debit_sen - l.credit_sen, 0);

describe('receipts and payments', () => {
  test('each line of a receipt or a payment at its own amount, money out below zero', async () => {
    const r = await report();
    expect(figures(r, undefined, '2026-11')).toEqual({
      // What was passed on of the stays' income comes off it.
      [CUSTOMERS]: 300_000, [STAYS]: 200_000 - 60_000, 'cost/airbnb/utilities/420-0010': 2_500, 'loans-in/460-0010': 5_000_000,
      'selling/900-B001': -9_000 - 100, 'salary/410-0010': -700_000, 'tax/491-0001': -5_000,
      'assets-out/330-0001': -40_000, 'assets-out/200-0001': -25_000, 'assets-out/390-0001': -1_000,
      // Petty cash 123.45, B-1's mops 200.00 and a third of B-2's line; B-1's software and B-2's.
      [MOPS]: -(12_345 + 20_000 + 3_333), [TILES]: -3_334, [SOFTWARE]: -(40_000 + 3_333),
    });
    expect(figures(r, undefined, '2026-12')).toEqual({
      'loans-in/405-0001': 20_000, 'revenue/renovation/326-0000': 20_000, 'selling/900-B001': -200, 'loans-out/360-0001': -15_000,
      // PI-1 whole; half of 300.00 less a 20.00 discount, and of 20.00.
      [TILES]: -(25_000 + 15_000 - 1_000), [SOFTWARE]: -(5_000 + 1_000),
      // No bill, or none of its lines: with the costs of the department that paid.
      'cost/renovation/ahead': -5_000, 'cost/renovation/400-0000': -8_000, 'cost/airbnb/others/400-0000': -9_000,
    });
    // What was taken off a receipt is on the receipt: 1,910.00 reached the bank for the stays.
    expect(sides(r, undefined, '2026-11').in).toBe(300_000 + 191_000 + 5_000_000 + 2_500);
  });

  test("opening, less what went out, plus what came in, is the ledger's balance", async () => {
    const r = await report();
    const held = (month: string, at: 'openingSen' | 'closingSen'): number => r.accounts.reduce((s, a) => s + a.months[month]![at], 0);
    let balance = ledgerBalance('2026-10-31');
    for (const [month, end] of [['2026-11', '2026-11-30'], ['2026-12', '2026-12-31']] as const) {
      expect(held(month, 'openingSen')).toBe(balance);
      balance += Object.values(figures(r, undefined, month)).reduce((s, sen) => s + sen, 0);
      expect([held(month, 'closingSen'), ledgerBalance(end)]).toEqual([balance, balance]);
    }
    expect(r.months).toEqual(['2026-11', '2026-12']);
    // Card payments the bank has not received: the one before the period arrived, the last one has not.
    expect(r.cardSen).toBe(7_700);
  });

  test('every bank and cash account, month by month: in, out, and moved between them', async () => {
    const r = await report();
    const at = Object.fromEntries(r.accounts.map((a) => [a.code, a]));
    // A retired account is still money; one never used is not listed.
    expect(Object.keys(at)).toEqual(['310-0010', '310-0020', '315-0010']);
    expect(at['315-0010']).toEqual({ code: '315-0010', name: 'PETTY CASH', months: {
      '2026-11': { openingSen: 50_000, inSen: 0, outSen: 12_345, betweenSen: 30_000, closingSen: 67_655 },
      '2026-12': { openingSen: 67_655, inSen: 0, outSen: 0, betweenSen: 0, closingSen: 67_655 },
    } });
    expect(at['310-0020']!.months['2026-11']).toEqual({ openingSen: 0, inSen: 5_000_000, outSen: 0, betweenSen: 100_000, closingSen: 5_100_000 });
    expect(at['310-0010']!.months['2026-11']!.betweenSen).toBe(-130_000);
    for (const month of r.months) {
      const sum = (key: 'inSen' | 'outSen'): number => r.accounts.reduce((s, a) => s + a.months[month]![key], 0);
      expect({ in: sum('inSen'), out: sum('outSen') }).toEqual(sides(r, undefined, month));
    }
  });

  test('a correction posted as REV-<a document> on its own day shows neither, whoever it was tagged to', async () => {
    const receipt = (je: string, on: string, doc: string, way: 1 | -1, over: Row = {}) =>
      entry(je, on, `ACJ ${doc}`, [['310-0010', way * 99_000], ['900-B001', way * 1_000], ['301-0000', way * -100_000]], over);
    const twice = receipt('JE-95', '2026-11-20', 'OR-1', 1);
    const undone = await report(world({ v_gl_entries: [...LINES, ...twice, ...receipt('JE-96', '2026-11-20', 'REV-OR-1', -1, SHARED)] }));
    expect(undone).toEqual(await report());
    // One of another day, or for another amount, is an entry like any other: the balances have it on its day.
    const later = await report(world({ v_gl_entries: [...LINES, ...twice, ...receipt('JE-96', '2026-12-09', 'REV-OR-1', -1)] }));
    expect(figures(later, undefined, '2026-11')[CUSTOMERS]).toBe(300_000 + 100_000);
    expect(figures(later, undefined, '2026-12')[CUSTOMERS]).toBe(-100_000);
    const part = await report(world({ v_gl_entries: [...LINES, ...twice, ...entry('JE-96', '2026-11-20', 'ACJ REV-OR-1', [['301-0000', 40_000], ['310-0010', -40_000]])] }));
    expect([figures(part)[CUSTOMERS], sides(part).out - sides(await report()).out]).toEqual([300_000 + 100_000 - 40_000, 40_000]);
  });

  test('the departments, Cleaning and Maintenance on their own, add up to the whole', async () => {
    const r = await report();
    expect(r.parts).toEqual(['rental', 'cleaning', 'maintenance', 'renovation', 'company']);
    expect(figures(r, 'cleaning')).toEqual({ [MOPS]: -32_345 });
    expect(figures(r, 'maintenance')).toEqual({ [MOPS]: -3_333 });
    expect(figures(r, 'company')).toMatchObject({ [SOFTWARE]: -3_333, 'loans-in/460-0010': 5_000_000 });
    // PV-3's own line is Rental's; what B-2's supply line was for is Renovation's.
    expect(figures(r, 'renovation')).toMatchObject({ [TILES]: -42_334, 'cost/renovation/ahead': -5_000 });
    const parts = r.parts.map((p) => sides(r, p));
    for (const s of ['in', 'out'] as const) expect(parts.reduce((sum, p) => sum + p[s], 0)).toBe(sides(r)[s]);
    // A ledger with no Maintenance team has no Maintenance: its lines are Rental's, as on the Profit and loss.
    const two = await report(world({ acc_sub_departments: SUBS.filter((s) => s.id !== MAINTENANCE) }));
    expect(two.parts).toEqual(['rental', 'cleaning', 'renovation', 'company']);
    expect(figures(two, 'rental')[MOPS]).toBe(-3_333);
  });

  test('a bill for a unit a renovation team uses is Renovation’s, its line still Rental’s on paper', async () => {
    const used = await report(world({
      conts_own_use_units: [{ id: 'u-2', used_by: 'inhouse_reno' }], acc_sub_departments: [...SUBS, sub('sub-inhouse', 'In-house Reno', 0, { department: 'supply', fixed_key: 'theconts' })],
    }));
    const r = await report(); // B-1's 400.00 is for u-2
    expect(figures(used, 'rental')[SOFTWARE] ?? 0).toBe(figures(r, 'rental')[SOFTWARE]! + 40_000);
    expect(figures(used, 'renovation')[SOFTWARE]).toBe((figures(r, 'renovation')[SOFTWARE] ?? 0) - 40_000);
    expect(figures(used)).toEqual(figures(r));
  });

  test("the owner's headings in order, with the running totals between them", async () => {
    const r = await report(world({ v_gl_entries: [...LINES, ...entry('JE-29', '2026-11-28', 'PV PV-29', [['999-0001', 700, SHARED], ['310-0010', -700]])] }));
    expect(labels(r)).toEqual([
      'Revenue', '  Airbnb income', '    550-0010 · STAYS', '  Renovation income', '    301-0000 · CUSTOMERS', '    326-0000 · CARD CLEARING',
      'Less: Cost of sales',
      '  Airbnb cost', '    Utilities', '      420-0010 · ACCRUED ELECTRICITY', '    Others', '      400-0000 · TRADE CREDITORS',
      '  Renovation cost', '    Fixture', '      601-0010 · TILES', '    400-0000 · TRADE CREDITORS', '    Paid ahead, no bill yet',
      '  Cleaning cost', '    670-0010 · CLEANING COSTS',
      '= Gross profit',
      'Less: Fixed salary', '  410-0010 · ACCRUED SALARIES',
      '= Profit after staff cost',
      'Less: Other expense', '  900-B001 · CARD CHARGES',
      'Less: Non-operating expense', '  Office and admin', '    900-W002 · SOFTWARE', '  999-0001 · SUNDRIES',
      '= Net profit before directors',
      'Less: Tax paid', '  491-0001 · TAX',
      '= Net cash from operating',
      'Less: Assets bought and deposits paid', '  200-0001 · FURNITURE', '  330-0001 · DEPOSITS PAID', '  390-0001 · ODD ONE',
      '= Net cash change before loans',
      'Add: Loans and related parties', '  405-0001 · OWING TO SISTER COMPANY', '  460-0010 · BANK LOAN',
      'Less: Loans and related parties', '  360-0001 · SISTER COMPANY',
      '= Receipts less payments',
    ]);
    // Each row is under the heading before it that it names, and every figure has its row, every account its figure.
    r.rows.forEach((x, i) => {
      const parent = r.rows.findIndex((y) => y.id === x.parent);
      expect([x.id, x.parent === null ? 0 : r.rows[parent]!.depth + 1, parent < i]).toEqual([x.id, x.parent === null ? x.depth - Number(x.kind === 'category') : x.depth, true]);
    });
    expect(new Set(r.rows.filter((x) => x.kind === 'row').map((x) => x.id))).toEqual(new Set(Object.keys(figures(r))));
    expect(new Set(r.rows.map((x) => x.id)).size).toBe(r.rows.length);
    // The rows the page has something of its own to say about are there.
    const at = (id: string) => r.rows.find((x) => x.id === id)?.label;
    expect([at(r.revenue), ...r.loans.map(at), at(r.beforeLoans), at(r.net)]).toEqual(['Revenue', 'Add: Loans and related parties', 'Less: Loans and related parties', 'Net cash change before loans', 'Receipts less payments']);
  });

  test("a cleaning customer's payment is the Cleaning team's, though it is booked in Rental", async () => {
    const plain = await report();
    const paidOn = (code: string): Row => ({ ...RENTAL, party_code: code, party_name: 'A CUSTOMER' });
    const r = await report(world({
      accounts: [...ACCOUNTS, account('300-0000', 'CUSTOMERS', ...ASSET)],
      v_gl_entries: [...LINES, ...entry('JE-35', '2026-11-05', 'SIPAY S-5', [['310-0010', 48_000], ['300-0000', -48_000, paidOn('300-C002')]]), ...entry('JE-36', '2026-11-06', 'SIPAY S-6', [['310-0010', 9_000], ['300-0000', -9_000, paidOn('300-G001')]])],
    }));
    expect(figures(r, 'cleaning')).toEqual({ ...figures(plain, 'cleaning'), 'revenue/cleaning/300-0000': 48_000 });
    expect(figures(r, 'rental')).toEqual({ ...figures(plain, 'rental'), 'revenue/airbnb/300-0000': 9_000 });
  });

  test("rent kept for a unit's owner is a group of its own, and rent that waits for its month is beside the rent", async () => {
    const plain = await report();
    const r = await report(world({
      accounts: [...ACCOUNTS, account('550-0060', 'RENT', 'INCOME', 'SALES'), account('405-0004', 'KEPT FOR OWNERS', ...OWED), account('471-0000', 'RENT AHEAD', ...OWED)],
      v_gl_entries: [...LINES,
        ...entry('JE-30', '2026-11-03', 'RCT R-30', [['310-0010', 200_000], ['405-0004', -200_000, RENTAL]]),
        ...entry('JE-31', '2026-11-04', 'RCT R-31', [['310-0010', 230_000], ['471-0000', -150_000, RENTAL], ['550-0060', -80_000, RENTAL]]),
        // The month's entry makes the rent income: no money moves.
        ...entry('JE-32', '2026-11-30', 'R2R 2026-11', [['471-0000', 150_000, RENTAL], ['550-0060', -150_000, RENTAL]]),
        // The owner is paid by a voucher with no bill, and a tenant gets back rent paid ahead.
        ...entry('JE-33', '2026-12-04', 'PV PV-33', [['405-0004', 180_000, RENTAL], ['310-0010', -180_000, { party_name: 'OWNER ONE' }]]),
        ...entry('JE-34', '2026-12-05', 'PV PV-34', [['471-0000', 50_000, RENTAL], ['310-0010', -50_000]]),
      ],
    }));
    expect(figures(r)).toEqual({ ...figures(plain), 'owners/405-0004': 200_000 - 180_000, 'revenue/rent/471-0000': 150_000 - 50_000, 'revenue/rent/550-0060': 80_000 });
    const all = labels(r);
    expect(all.slice(all.indexOf('  Long-term rental income'), all.indexOf('  Renovation income'))).toEqual(['  Long-term rental income', '    550-0060 · RENT', '    471-0000 · RENT AHEAD']);
    expect(all.slice(all.indexOf('= Net cash from operating') + 1).slice(0, 2)).toEqual(['Rent held for owners', '  405-0004 · KEPT FOR OWNERS']);
  });
});

describe("AutoCount's payments", () => {
  let line = 0;
  const kept = (pi_no: string, doc_date: string, supplier_code: string, ...lines: Array<[string, number, Row?]>): Row[] => [
    ...lines.map(([account_code, sen, over]) => ({ company_id: CO, pi_no, line_no: ++line, doc_date, supplier_code, account_code, project: 'A-1(A)', description: null, debit_sen: Math.max(sen, 0), credit_sen: Math.max(-sen, 0), ...over })),
    { company_id: CO, pi_no, line_no: ++line, doc_date, supplier_code, account_code: supplier_code, project: null, description: null, debit_sen: 0, credit_sen: lines.reduce((s, [, sen]) => s + sen, 0) },
  ];
  const toSupplier = (code: string, over: Row = {}): Row => ({ party_code: code, party_name: 'SUPPLIER TWO', notes: 'BANK ONE', ...over });
  const paidTo = (missing: Record<string, string[]> = {}) => world({
    v_gl_entries: [...LINES,
      // The bill's tiles and its discount; laundry of the Cleaning team's, on a line of Rental's; a line of no bill here.
      ...entry('JE-60', '2026-11-20', 'ACJ AC-6', [['400-0000', 9_000, toSupplier('400-T', PROJECT)], ['310-0010', -9_000]]),
      ...entry('JE-61', '2026-11-21', 'ACJ AC-7', [['405-0000', 4_000, toSupplier('405-L', { ...RENTAL, party_name: 'LAUNDRY' })], ['310-0010', -4_000]]),
      ...entry('JE-62', '2026-11-22', 'ACJ AC-8', [['400-0000', 600, toSupplier('400-X', SHARED)], ['310-0010', -600]]),
      // A supplier gives money back.
      ...entry('JE-63', '2026-11-23', 'ACJ OR-9', [['310-0010', 1_500], ['400-0000', -1_500, toSupplier('400-T')]]),
    ],
    acc_autocount_pi_lines: [
      ...kept('PI-1', '2026-11-18', '400-T', ['601-0010', 10_000, { description: 'Floor tiles' }], ['601-0010', -1_000]),
      ...kept('PI-2', '2026-11-10', '405-L', ['670-0010', 4_000, { project: 'CLEANING', description: 'Towels' }]),
      ...kept('PI-3', '2026-11-20', '400-Y', ['900-W002', 600]),
    ],
  }, missing);

  test("read through the supplier's bills, on the payment's own unit or project and in its own department", async () => {
    const plain = await report(), r = await report(paidTo());
    const more = (part: Part): Record<string, number> => Object.fromEntries(Object.entries(figures(r, part)).map(([id, sen]) => [id, sen - (figures(plain, part)[id] ?? 0)]).filter(([, sen]) => sen !== 0));
    // The bill's, less what came back; the team's; and what has no bill here, on the creditor among Company's expenses.
    expect([more('renovation'), more('cleaning'), more('company'), more('rental')]).toEqual([{ [TILES]: -9_000 + 1_500 }, { [MOPS]: -4_000 }, { 'running/400-0000': -600 }, {}]);
    expect(names(r, TILES, '2026-11')).toEqual({ 'HOUSE SEVEN': -3_334 - 9_000, 'SUPPLIER TWO': 1_500 });
    expect(await moneyEntries(paidTo(), CO, '2026-11-20', '2026-11-20', null, TILES)).toMatchObject([
      { jeNo: 'JE-60', who: 'SUPPLIER TWO', place: 'HOUSE SEVEN', note: 'Floor tiles', amountSen: -10_000 }, { jeNo: 'JE-60', note: null, amountSen: 1_000 },
    ]);
    // The page says how they were read, in the months that have any.
    expect([plain.autocount, r.autocount]).toEqual([[], ['2026-11']]);
    // Nothing is lost of what left the bank.
    expect(sides(r).out - sides(plain).out).toBe(9_000 + 4_000 + 600);
    // Bills that cannot be read are said, never left on the creditors.
    await expect(report(paidTo({ acc_autocount_pi_lines: ['project'] }))).rejects.toThrow(/^AutoCount invoices: /);
  });

  test("a bill from before the ledger, paid by a voucher of ours, through AutoCount's lines of it", async () => {
    const older = (lines: Row[]) => report(world({
      v_gl_entries: [...LINES, ...entry('JE-64', '2026-12-10', 'PV PV-64', [['400-0000', 5_000, { party_name: 'SUPPLIER TWO' }], ['310-0010', -5_000]])],
      payment_vouchers: [...TABLES.payment_vouchers!, { id: 'id-PV-64', pv_number: 'PV-64', company_id: CO }],
      pv_allocations: [...TABLES.pv_allocations!, paid('id-PV-64', { pi_id: 'pi-3', amount_sen: 5_000 })],
      purchase_invoices: [...TABLES.purchase_invoices!, { id: 'pi-3', company_id: CO, invoice_number: 'THEIR-8', autocount_pi_no: 'PI-0007' }],
      acc_autocount_pi_lines: lines,
    }));
    const extra = async (lines: Row[]) => { const [a, b] = [figures(await older(lines)), figures(await report())]; return Object.fromEntries(Object.entries(a).flatMap(([id, sen]) => (sen === b[id] ? [] : [[id, sen - (b[id] ?? 0)]]))); };
    expect(await extra(kept('PI-0007', '2026-07-01', '400-T', ['601-0010', 6_000], ['900-W002', 4_000]))).toEqual({ [TILES]: -3_000, [SOFTWARE]: -2_000 });
    expect(await extra([])).toEqual({ 'cost/renovation/400-0000': -5_000 });
  });
});

describe('the names under a row', () => {
  test('whose money it is and what it was for, on a customers or suppliers account', async () => {
    const more = await report(world({ v_gl_entries: [...LINES,
      // The same supplier, typed as the system has it, for two units on one voucher and for none.
      ...entry('JE-40', '2026-12-09', 'ACJ AC-2', [['400-0000', 4_000, { party_name: 'SUPPLIER TWO', ...UNIT_2 }], ['400-0000', 3_000, { party_name: 'SUPPLIER TWO', ...UNIT_1 }], ['400-0000', 500, { party_name: 'SUPPLIER TWO' }], ['310-0010', -7_500]]),
    ] }));
    // PV-5 says no supplier: its number is all there is.
    expect(names(more, 'cost/renovation/400-0000')).toEqual({ 'PV-5': -8_000, 'SUPPLIER TWO > TOWER A-1': -3_000, 'SUPPLIER TWO > TOWER A-2': -4_000, 'SUPPLIER TWO > No unit or project': -500 });
    expect(names(more, 'cost/airbnb/others/400-0000')).toEqual({ 'SUPPLIER TWO > TOWER A-1': -9_000 });
    expect(names(more, 'cost/renovation/ahead')).toEqual({ 'SUPPLIER TWO > No unit or project': -5_000 });
    expect(names(more, CUSTOMERS)).toEqual({ 'MR ONE > No unit or project': 300_000 });
  });

  test('the unit or project on any other, else whom it went to, the words, the document', async () => {
    const r = await report();
    expect(names(r, STAYS)).toEqual({ 'TOWER A-1': 200_000, 'TOWER A-2': -60_000 });
    expect(r.buildings).toEqual({ 'TOWER A-1': 'TOWER', 'TOWER A-2': 'TOWER', 'HOUSE SEVEN': 'HOUSE' });
    expect(names(r, 'salary/410-0010')).toEqual({ STAFF: -700_000 });
    expect(names(r, 'selling/900-B001')).toEqual({ Fee: -9_000, 'JE-06': -100, 'S-1': -200 });
    // A bill's lines have their own unit or project, not the voucher's; one with neither goes by the supplier.
    expect(names(r, SOFTWARE, '2026-11')).toEqual({ 'TOWER A-2': -40_000, 'SUPPLIER ONE': -3_333 });
    expect(names(r, TILES)).toEqual({ 'HOUSE SEVEN': -3_334, 'SUPPLIER TWO': -25_000, Discount: 1_000, 'PV-7': -15_000 });
    expect(names(r, MOPS)).toEqual({ 'C-1': -12_345, 'SUPPLIER ONE': -23_333 });
  });

  test('a unit let under two listings is one name, and its entries say which of the two', async () => {
    const listed = (id: string, unit_code: string, main_unit_code: string | null): Row => ({ id, building: 'TOWER', unit_code, unit_number: null, main_unit_code });
    const two = () => world({
      // A-3's first listing has nothing in the period. A-4 (2) has another owner: main_unit_code is null, as the view says it.
      conts_units: [...TABLES.conts_units!, listed('u-1b', 'A-1 (2)', 'A-1'), listed('u-3b', 'A-3 (2)', 'A-3'), listed('u-4b', 'A-4 (2)', null)],
      v_gl_entries: [...LINES,
        ...entry('JE-50', '2026-11-20', 'ABNB P-2', [['310-0010', 95_000], ['550-0010', -70_000, { ...RENTAL, unit_id: 'u-1b' }], ['550-0010', -20_000, { ...RENTAL, unit_id: 'u-3b' }], ['550-0010', -5_000, { ...RENTAL, unit_id: 'u-4b' }]]),
        ...entry('JE-51', '2026-11-21', 'ACJ AC-3', [['400-0000', 6_000, { party_name: 'SUPPLIER TWO', unit_id: 'u-1b' }], ['310-0010', -6_000]]),
      ],
    });
    const r = await report(two());
    expect(names(r, STAYS, '2026-11')).toEqual({ 'TOWER A-1': 200_000 + 70_000, 'TOWER A-2': -60_000, 'TOWER A-3': 20_000, 'TOWER A-4 (2)': 5_000 });
    expect(figures(r)[STAYS]).toBe(figures(await report())[STAYS]! + 95_000);
    // Under a supplier too; and each name there is has its building.
    expect(names(r, 'cost/renovation/400-0000')).toMatchObject({ 'SUPPLIER TWO > TOWER A-1': -6_000 });
    expect(r.buildings).toMatchObject({ 'TOWER A-1': 'TOWER', 'TOWER A-3': 'TOWER', 'TOWER A-4 (2)': 'TOWER' });
    const own = (await moneyEntries(two(), CO, '2026-11-01', '2026-12-31', null, STAYS)).filter((e) => e.names[0] === 'TOWER A-1');
    expect(own.map((e) => [e.jeNo, e.place, e.amountSen])).toEqual([['JE-04', 'TOWER A-1', 200_000], ['JE-50', 'TOWER A-1 (2)', 70_000]]);
  });
});

describe('the arithmetic', () => {
  test('what an entry did to each account: the outside money on those that moved its way, the largest first', () => {
    const moves = (...nets: Array<[string, number]>) => Object.fromEntries([...movesOf(new Map(nets))].map(([code, m]) => [code, [m.outsideSen, m.betweenSen]]));
    expect(moves(['a', 100], ['b', -100])).toEqual({ a: [0, 100], b: [0, -100] });
    expect(moves(['a', 500], ['b', -200])).toEqual({ a: [300, 200], b: [0, -200] });
    expect(moves(['a', -50], ['b', -30], ['c', 60])).toEqual({ a: [-20, -30], b: [0, -30], c: [0, 60] });
    expect(moves(['a', 70])).toEqual({ a: [70, 0] });
  });
});

describe("an account's own lines", () => {
  const entries = (row: string, part: Part | null = null, from = '2026-11-01', to = '2026-12-31') => moneyEntries(world(), CO, from, to, part, row);

  test('say when, what for, whose, and which bank or cash account moved', async () => {
    expect(await entries(MOPS, 'cleaning')).toEqual([
      { jeNo: 'JE-11', entryDate: '2026-11-10', sourceType: 'CLM', sourceDocNo: 'C-1', reference: 'C-1', names: ['C-1'], who: null, place: null, note: null, bank: 'PETTY CASH', amountSen: -12_345 },
      { jeNo: 'JE-12', entryDate: '2026-11-11', sourceType: 'PV', sourceDocNo: 'PV-3', reference: 'PV-3', names: ['SUPPLIER ONE'], who: null, place: null, note: 'Mops', bank: 'BANK ONE', amountSen: -20_000 },
    ]);
    expect((await entries(CUSTOMERS))[0]).toMatchObject({ reference: 'OR-7 · SO-7', names: ['MR ONE', 'No unit or project'], who: null, amountSen: 300_000 });
    // Whom a payment went to is on its bank line when the line itself does not say; a name that says it already is enough.
    expect((await entries('salary/410-0010'))[0]).toMatchObject({ names: ['STAFF'], who: null, amountSen: -700_000 });
    expect((await entries('assets-out/330-0001'))[0]).toMatchObject({ names: ['STAFF'], place: null });
    expect((await entries(SOFTWARE))[0]).toMatchObject({ names: ['TOWER A-2'], who: 'SUPPLIER ONE', place: 'TOWER A-2' });
    // AutoCount's is in the bank line's words, less the identity number; its own line only names the bank.
    expect(await entries('cost/airbnb/others/400-0000')).toMatchObject([{ jeNo: 'JE-15', names: ['SUPPLIER TWO', 'TOWER A-1'], place: 'TOWER A-1', note: null }]);
    // A charge on a move between two accounts left the one that paid it.
    expect((await entries('selling/900-B001'))[1]).toMatchObject({ jeNo: 'JE-06', bank: 'BANK ONE', amountSen: -100 });
    expect(await entries('cost/renovation/ahead')).toMatchObject([{ jeNo: 'JE-13', names: ['SUPPLIER TWO', 'No unit or project'], amountSen: -5_000 }]);
    expect(await entries('cost/renovation/ahead', null, '2026-11-01', '2026-11-30')).toEqual([]);
  });

  test("add up to the account's figure, name by name", async () => {
    const r = await report();
    const left = new Map<string, number>();
    const add = (row: string, names: string[], sen: number) => { const id = JSON.stringify([row, names]); left.set(id, (left.get(id) ?? 0) + sen); };
    for (const { id } of r.rows.filter((x) => x.kind === 'row')) for (const e of await entries(id)) add(id, e.names, e.amountSen);
    expect(left.size).toBeGreaterThan(20);
    for (const f of r.figures) add(f.row, f.names, -f.sen);
    expect([...left].filter(([, sen]) => sen !== 0)).toEqual([]);
  });
});

describe("Rental's own statement", () => {
  /* A-2 is a unit we only manage: a tenant's rent, kept for its owner, and passed on by AutoCount, on the rent's own account,
     then by a voucher. A-1's tenant gets some rent back. */
  const accounts = [...ACCOUNTS, account('550-0060', 'RENT', 'INCOME', 'SALES'), account('405-0004', 'RENT KEPT FOR OWNERS', ...OWED), account('652-0000', "OWNERS' SHARE", 'EXPENSE', 'COST OF GOODS SOLD')];
  const own = (over: Partial<typeof TABLES> = {}) => world({ accounts, v_gl_entries: [
    ...LINES,
    ...entry('JE-60', '2026-11-20', 'RCT R-60', [['310-0010', 180_000], ['405-0004', -180_000, { ...RENTAL, ...UNIT_2 }]]),
    ...entry('JE-61', '2026-11-21', 'ACJ AC-61', [['550-0060', 100_000, { ...RENTAL, ...UNIT_2 }], ['310-0010', -100_000]]),
    ...entry('JE-62', '2026-12-21', 'PV PV-62', [['405-0004', 70_000, { ...RENTAL, ...UNIT_2 }], ['310-0010', -70_000]]),
    ...entry('JE-63', '2026-11-22', 'PV PV-63', [['550-0060', 5_000, { ...RENTAL, ...UNIT_1 }], ['310-0010', -5_000]]),
    ...entry('JE-64', '2026-12-10', 'PV PV-64', [['652-0000', 90_000, { ...RENTAL, ...UNIT_1 }], ['310-0010', -90_000]]),
  ], ...over });
  /* A-1 was let long term until the end of November. */
  const PLACES: Record<string, Record<string, UnitPlace>> = { '2026-11': { 'u-1': 'lt', 'u-2': 'lm' }, '2026-12': { 'u-1': 'ps', 'u-2': 'lm' } };
  const places = new Map(Object.entries(PLACES));
  const statement = (sb = own(), types: Parameters<typeof moneyInOut>[4] = { ok: true, places }) => moneyInOut(sb, CO, '2026-11-01', '2026-12-31', types);

  test('its Profit and loss’s categories in order, with the running totals between them', async () => {
    expect(labels(await statement())).toEqual([
      'Income', '  550-0010 · STAYS', '  550-0060 · RENT', '  405-0004 · RENT KEPT FOR OWNERS',
      'Less: Deductions', '  Utilities', '    420-0010 · ACCRUED ELECTRICITY',
      '= Net income',
      "Less: Owners' part", "  652-0000 · OWNERS' SHARE", '  405-0004 · RENT KEPT FOR OWNERS, passed on to owners', '  550-0060 · RENT, passed on to owners',
      '= Operator income',
      'Less: Expenses', '  Airbnb cost', '    400-0000 · TRADE CREDITORS', '  Other expense', '    900-B001 · CARD CHARGES', '  Non-operating expense', '    Office and admin', '      900-W002 · SOFTWARE',
      '= Net cash from operating',
      'Less: Assets bought and deposits paid', '  330-0001 · DEPOSITS PAID',
      '= Net cash change before loans',
      '= Receipts less payments',
    ]);
  });

  test("each figure with the contract type its unit was on in the money's own month", async () => {
    const r = await statement();
    expect([r.revenue, r.untyped]).toEqual(['income', null]);
    const at = (month: string) => r.figures.filter((f) => f.month === month).map((f) => [f.row, f.type, f.sen]).sort();
    expect(at('2026-11')).toEqual([
      ['assets-out/330-0001', 'noUnit', -40_000],
      ['deductions/utilities/420-0010', 'noUnit', 2_500],
      ['expenses/running/office/900-W002', 'lm', -40_000],
      ['expenses/selling/900-B001', 'noUnit', -9_000],
      ['income/405-0004', 'lm', 180_000],
      ['income/550-0010', 'lm', -60_000],
      ['income/550-0010', 'lt', 200_000],
      // Paid back to the tenant: no owner's.
      ['income/550-0060', 'lt', -5_000],
      ['owners/550-0060', 'lm', -100_000],
    ]);
    expect(at('2026-12')).toEqual([['expenses/airbnb/400-0000', 'ps', -9_000], ['owners/405-0004', 'lm', -70_000], ['owners/652-0000', 'ps', -90_000]]);
    // A unit Property OS does not know has no contract.
    const unknown = await statement(own(), { ok: true, places: new Map([['2026-11', {}], ['2026-12', PLACES['2026-12']!]]) });
    expect(new Set(unknown.figures.filter((f) => f.month === '2026-11').map((f) => f.type))).toEqual(new Set(['none', 'noUnit']));
  });

  test("is Rental's part of the company's, to the sen, and no one else's", async () => {
    const [r, all] = [await statement(), await report(own())];
    expect(new Set(r.figures.map((f) => f.part))).toEqual(new Set(['rental']));
    for (const month of r.months) expect(sides(r, 'rental', month)).toEqual(sides(all, 'rental', month));
    // The rest is the same answer: the departments there are, and what the bank and cash accounts held.
    expect([r.parts, r.accounts, r.cardSen]).toEqual([all.parts, all.accounts, all.cardSen]);
  });

  test('is there without the types when they cannot be had', async () => {
    const r = await statement(own(), Promise.resolve({ ok: false, status: 502, reason: 'The Unit report could not be reached.' }));
    expect(r.untyped).toBe('The Unit report could not be reached.');
    expect(r.figures.every((f) => !('type' in f))).toBe(true);
    expect(figures(r)).toEqual(figures(await statement()));
  });

  test("a row's own lines add up to its figure", async () => {
    const r = await statement();
    for (const { id } of r.rows.filter((x) => x.kind === 'row')) {
      const lines = await moneyEntries(own(), CO, '2026-11-01', '2026-12-31', 'rental', id);
      expect([id, lines.reduce((s, e) => s + e.amountSen, 0)]).toEqual([id, figures(r)[id]]);
    }
    expect(await moneyEntries(own(), CO, '2026-11-01', '2026-12-31', 'rental', 'owners/550-0060')).toMatchObject([{ jeNo: 'JE-61', names: ['TOWER A-2'], amountSen: -100_000 }]);
  });
});

describe("Renovation's two brands", () => {
  const THE_CONTS = { sub_department_id: 'sub-conts' }, HERS = { project_id: 8 };
  const supplier = (over: Row = {}): Row => ({ party_code: '400-T', party_name: 'SUPPLIER TWO', ...over });
  const customer = (over: Row = {}): Row => ({ party_name: 'MS TWO', ...over });
  /** AutoCount's bill of one line. */
  const kept = (pi_no: string, line_no: number, sen: number, project: string): Row => ({ company_id: CO, pi_no, line_no, doc_date: '2026-11-01', supplier_code: '400-T', account_code: '601-0010', project, description: null, debit_sen: sen, credit_sen: 0 });
  const two = (lines: Row[], over: Partial<typeof TABLES> = {}) => world({
    accounts: [...ACCOUNTS, account('302-0000', 'INHOUSE CUSTOMERS', ...ASSET)],
    acc_sub_departments: [...SUBS, sub('sub-dc', 'Renovation', 0, { department: 'supply', fixed_key: 'dreamcrafter' }), sub('sub-conts', 'In-house Reno', 1, { department: 'supply', fixed_key: 'theconts' })],
    project_brands: [{ company_id: CO, name: 'THE CONTS', finance_kind: 'INHOUSE_RENOVATION' }, { company_id: CO, name: 'DREAM', finance_kind: 'RENOVATION' }],
    projects: [{ ...TABLES.projects![0]!, brand: 'DREAM' }, { id: 8, company_id: CO, code: 'P-8', name: 'HOUSE EIGHT', building: null, brand: 'THE CONTS' }],
    acc_autocount_pi_lines: [kept('PI-20', 1, 700, 'INHSE RENO'), kept('PI-21', 2, 800, 'RENO EXP')],
    v_gl_entries: lines, ...over,
  });
  const brands = (r: MoneyInOut): Record<string, Record<string, number>> => {
    const out: Record<string, Record<string, number>> = {};
    for (const f of r.figures) { const row = out[f.row] ??= {}; const brand = String(f.brand); row[brand] = (row[brand] ?? 0) + f.sen; }
    return out;
  };
  /** One amount for each thing a line may say, on accounts of their own: the brand it comes to. */
  const brandOf = async (code: string, more: Row, sen = 500, source = 'ACJ AC-70'): Promise<unknown> => {
    const r = await report(two(entry('JE-70', '2026-11-20', source, [[code, sen, more], ['310-0010', -sen]])));
    expect(r.figures).toHaveLength(1);
    return r.figures[0]!.brand;
  };

  test('by the team it is on, whatever else it says', async () => {
    expect(await brandOf('601-0010', THE_CONTS)).toBe('theconts');
    expect(await brandOf('601-0010', { ...THE_CONTS, ...PROJECT })).toBe('theconts');
    expect(await brandOf('400-0000', supplier({ ...HERS, sub_department_id: 'sub-dc' }))).toBe('dreamcrafter');
  });

  test('a cost of no team is Dream Crafter’s, as on the Profit and loss, and so is any other line that is no one’s', async () => {
    for (const code of ['601-0010', '330-0001', '360-0001']) expect([code, await brandOf(code, HERS)]).toEqual([code, 'dreamcrafter']);
  });

  test("a customer's money by the project, else by which brand's customers the account is for", async () => {
    expect(await brandOf('302-0000', customer(), -500, 'SOPAY pay-9')).toBe('theconts');
    expect(await brandOf('301-0000', customer(), -500, 'SOPAY pay-9')).toBe('dreamcrafter');
    // A Dream Crafter project's customer, on the other account.
    expect(await brandOf('302-0000', customer(PROJECT), -500, 'ACJ OR-9')).toBe('dreamcrafter');
    expect(await brandOf('301-0000', customer(HERS), -500, 'ACJ OR-9')).toBe('theconts');
  });

  test("a supplier's by the project, else by AutoCount's own project on the bill, else by the unit", async () => {
    expect(await brandOf('400-0000', supplier(HERS))).toBe('theconts');
    expect(await brandOf('400-0000', supplier(), 700)).toBe('theconts');
    expect(await brandOf('400-0000', supplier(), 800)).toBe('dreamcrafter');
    // The same amount as the other brand's bill, for a project of its own.
    expect(await brandOf('400-0000', supplier(PROJECT), 700)).toBe('dreamcrafter');
    // A unit the company lets, with no project: its own people's work. Nothing at all: as any cost of no team.
    expect(await brandOf('400-0000', supplier(UNIT_1))).toBe('theconts');
    expect(await brandOf('400-0000', supplier())).toBe('dreamcrafter');
  });

  test("a voucher's by its bills' own lines, and only Renovation has brands; together they are Renovation's", async () => {
    const lines = [...LINES, ...entry('JE-71', '2026-11-21', 'SOPAY pay-9', [['310-0010', 90_000], ['302-0000', -90_000, customer()]])];
    const over = { ap_invoice_lines: TABLES.ap_invoice_lines!.map((l) => (l.debit_account_code === '601-0010' ? { ...l, ...THE_CONTS } : l)) };
    const [r, plain] = [await report(two(lines, over)), await report(two(lines))];
    expect(brands(r)[TILES]).toEqual({ theconts: -3_334, dreamcrafter: figures(r)[TILES]! + 3_334 });
    expect(brands(r)['revenue/renovation/302-0000']).toEqual({ theconts: 90_000 });
    expect(brands(plain)[TILES]).toEqual({ dreamcrafter: figures(plain)[TILES] });
    expect(figures(r)).toEqual(figures(plain));
    expect(r.figures.filter((f) => f.part === 'renovation' && !f.brand)).toEqual([]);
    expect(r.figures.filter((f) => f.part !== 'renovation' && 'brand' in f)).toEqual([]);
    // Its entries say so too, the voucher's one line by each bill's.
    expect((await moneyEntries(two(lines, over), CO, '2026-11-01', '2026-12-31', 'renovation', TILES)).map((e) => [e.jeNo, e.brand, e.amountSen])).toContainEqual(['JE-12', 'theconts', -3_334]);
    expect((await moneyEntries(two(lines, over), CO, '2026-11-01', '2026-12-31', null, MOPS)).filter((e) => 'brand' in e)).toEqual([]);
  });

  test('a project or a brand that cannot be read is said, never Dream Crafter’s', async () => {
    const lines = entry('JE-72', '2026-11-20', 'ACJ AC-72', [['400-0000', 500, supplier(HERS)], ['310-0010', -500]]);
    for (const [missing, what] of [[{ projects: ['brand'] }, 'projects'], [{ project_brands: ['finance_kind'] }, 'project brands']] as const) {
      await expect(report(world({ v_gl_entries: lines }, missing as unknown as Record<string, string[]>))).rejects.toThrow(new RegExp(`^${what}: `));
    }
  });
});

describe('who reads it', () => {
  const app = (perms: string[], missing: Record<string, string[]> = {}, email = 'a@b.c') => {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('houzsUser' as never, { name: 'x', email, permissions_set: new Set(perms) } as never);
      c.set('supabase' as never, world({}, missing) as never);
      c.set('companyId' as never, CO as never);
      c.set('allowedCompanyIds' as never, [CO] as never);
      await next();
    });
    a.get('/r', moneyInOutHandler as never);
    a.get('/e', moneyEntriesHandler as never);
    const env = { CONTS_SSO_SECRET: 'x'.repeat(40), PUBLIC_APP_URL: 'https://erp.example.com' };
    return async (path: string): Promise<[number, Record<string, unknown>]> => { const res = await a.request(path, undefined, env); return [res.status, await res.json() as Record<string, unknown>]; };
  };
  const BOOKS = ['scm.payment_voucher.post'];
  const PERIOD = 'from=2026-11-01&to=2026-11-30';
  afterEach(() => vi.unstubAllGlobals());

  test("the statements' key, a period of whole days, and an account of the report", async () => {
    for (const path of ['/r', '/e']) {
      expect((await app([])(`${path}?${PERIOD}`))[0]).toBe(403);
      expect((await app(BOOKS)(`${path}?from=2026-11&to=2026-11-30`))[0]).toBe(400);
    }
    const [status, body] = await app(BOOKS)(`/r?${PERIOD}`);
    expect([status, (body as unknown as MoneyInOut).parts.length]).toEqual([200, 5]);
    expect((await app(BOOKS)(`/e?${PERIOD}&view=overall&row=tax/491-0001`))[1]).toMatchObject({ entries: [{ jeNo: 'JE-08', amountSen: -5_000 }] });
    expect((await app(BOOKS)(`/e?${PERIOD}&view=rental&row=tax/491-0001`))[1]).toEqual({ entries: [] });
    for (const query of ['view=overall', 'view=nowhere&row=tax/491-0001']) expect((await app(BOOKS)(`/e?${PERIOD}&${query}`))[0]).toBe(400);
  });

  test("Rental's asks Property OS for the units' contract types in every month, and only Rental's does", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const units = { 'u-1': 'ps', 'u-2': 'lm' };
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { months: string[] };
      asked.push(body);
      return new Response(JSON.stringify({ months: Object.fromEntries(body.months.map((m) => [m, { units }])) }));
    });
    const types = (body: Record<string, unknown>) => new Set((body as unknown as MoneyInOut).figures.map((f) => f.type));
    const [status, rental] = await app(BOOKS)('/r?from=2026-10-15&to=2026-12-31&view=rental');
    expect([status, rental.untyped, types(rental)]).toEqual([200, null, new Set(['ps', 'lm', 'noUnit'])]);
    expect(asked).toMatchObject([{ months: ['2026-10', '2026-11', '2026-12'], unitsOnly: true }]);
    expect(types((await app(BOOKS)(`/r?${PERIOD}`))[1])).toEqual(new Set([undefined]));
    // Without the statements' key nothing is asked.
    expect((await app([])(`/r?${PERIOD}&view=rental`))[0]).toBe(403);
    expect(asked).toHaveLength(1);
  });

  test("Rental's comes without the types, and says why, when Property OS does not answer or the person has no email", async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'Not open to you.' } }), { status: 403 }));
    const refused = await app(BOOKS)(`/r?${PERIOD}&view=rental`);
    expect([refused[0], refused[1].untyped, (refused[1] as unknown as MoneyInOut).figures.length > 0]).toEqual([200, 'Not open to you.', true]);
    expect((await app(BOOKS, {}, '')(`/r?${PERIOD}&view=rental`))[1].untyped).toBe('Your account has no email to ask the Unit report with.');
  });

  test('a read that fails is said, never a smaller figure', async () => {
    for (const missing of [{ v_gl_entries: ['department'] }, { ap_invoice_lines: ['sub_department_id'] }, { pv_allocations: ['applied_sen'] }, { accounts: ['acc_money'] }, { conts_units: ['building'] }, { conts_units: ['main_unit_code'] }, { projects: ['building'] }]) {
      const [status, body] = await app(BOOKS, missing)(`/r?${PERIOD}`);
      expect([status, String(body.message)]).toEqual([500, expect.stringMatching(/^Receipts and payments could not be read: /)]);
    }
  });
});
