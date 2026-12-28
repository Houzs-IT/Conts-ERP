/* Receipts and payments: money in less money out (owner, 28 Dec 2026). Pinned:
     · an entry is a receipt or a payment by what it did to the bank and cash accounts together; a move between them is
       neither, whatever else is on the entry;
     · its other lines are on that side at their own amounts, so opening + receipts − payments = the ledger's closing;
     · a supplier's voucher reads as what its bills were for, in their departments; a part payment in proportion to the
       sen; what has no bill yet, or a bill whose lines are not here, is said as that;
     · what a receipt had taken off, a cost paid back, and income paid back have groups of their own;
     · loans and related parties are a group on both sides; an account the chart files nowhere else is not lost;
     · rent kept for the owner of a unit we only manage is a group on both sides, no supplier's; rent that waits for its
       month is beside the rent;
     · the departments add up to the whole; drafts, reversal pairs and other companies are not here;
     · a bill's line for a unit a renovation team uses is Renovation's, as the bill's own entry has it;
     · a row's money goes by the customer or supplier and, under them, the unit or project, or by the unit or project alone,
       else by whom it went to, the words on it or its document; an identity number after a name is left out;
     · an account's own lines add up to its figure, name by name, each with the bank or cash account it moved; both are read
       with the statements' key. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { moneyEntries, moneyEntriesHandler, moneyInOut, moneyInOutHandler, movesOf, shareOver, type MoneyInOut, type Part } from '../src/conts/money-in-out';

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
  account('551-0001', 'STAYS', 'INCOME', 'SALES'), account('801-0001', 'PARKING', 'INCOME', 'OTHER INCOMES'),
  account('651-0001', 'CLEANING COSTS', 'EXPENSE', 'COST OF GOODS SOLD'), account('651-0002', 'TILES', 'EXPENSE', 'COST OF GOODS SOLD'),
  account('901-0001', 'SOFTWARE', 'EXPENSE', 'EXPENSES'), account('901-0002', 'CARD CHARGES', 'EXPENSE', 'EXPENSES'),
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
  ...entry('JE-04', '2026-11-03', 'ABNB P-1', [['310-0010', 191_000], ['901-0002', 9_000, { ...RENTAL, notes: 'Fee' }], ['551-0001', -200_000, { ...RENTAL, ...UNIT_1, notes: 'Stays of the week' }]]),
  // Moves between the company's own accounts, one with a 1.00 charge on it: only the charge left the company.
  ...entry('JE-05', '2026-11-04', 'MANUAL', [['315-0010', 30_000], ['310-0010', -30_000]]),
  ...entry('JE-06', '2026-11-05', 'MANUAL', [['310-0020', 100_000], ['901-0002', 100, SHARED], ['310-0010', -100_100]]),
  // Money lent, a deposit given, wages, tax, a table bought, and a cost paid back.
  ...entry('JE-07', '2026-11-06', 'RCT R-1', [['310-0020', 5_000_000], ['460-0010', -5_000_000, SHARED]]),
  ...entry('JE-08', '2026-11-07', 'PV PV-1', [['330-0001', 40_000, RENTAL], ['410-0010', 700_000, SHARED], ['491-0001', 5_000, SHARED], ['200-0001', 25_000, SHARED], ['310-0010', -770_000, { party_name: 'STAFF' }]]),
  ...entry('JE-09', '2026-11-08', 'RCT R-2', [['310-0010', 2_500], ['420-0010', -2_500, RENTAL]]),
  // Rent passed on: income going out. An account the chart files nowhere else.
  ...entry('JE-10', '2026-11-09', 'PV PV-2', [['551-0001', 60_000, { ...RENTAL, ...UNIT_2 }], ['390-0001', 1_000], ['310-0010', -61_000]]),
  // Petty cash spent by the Cleaning team.
  ...entry('JE-11', '2026-11-10', 'CLM C-1', [['651-0001', 12_345, CLEAN], ['315-0010', -12_345]]),
  // Suppliers: PV-3 pays bill B-1 whole and 100.00 of B-2; PV-4 pays 50.00 with no bill and purchase invoice PI-1; PV-5 a
  // bill whose lines are not here; PV-7 what AutoCount left of its PI-0099; AutoCount's payment names no bill, and says whom
  // it paid in the words of its bank line.
  ...entry('JE-12', '2026-11-11', 'PV PV-3', [['405-0000', 70_000, { ...RENTAL, party_name: 'SUPPLIER ONE' }], ['310-0010', -70_000]]),
  ...entry('JE-13', '2026-12-01', 'PV PV-4', [['400-0000', 35_000, { party_name: 'SUPPLIER TWO', notes: 'Tiles' }], ['310-0010', -35_000]]),
  ...entry('JE-14', '2026-12-02', 'PV PV-5', [['400-0000', 8_000], ['310-0010', -8_000]]),
  ...entry('JE-15', '2026-12-03', 'ACJ AC-1', [['400-0000', 9_000, { ...RENTAL, ...UNIT_1, notes: 'BANK ONE' }], ['310-0010', -9_000, { notes: 'Supplier  Two. (000101-14-0000)' }]]),
  // The sister company lends and is paid back; the card payment reaches the bank less its charge.
  ...entry('JE-16', '2026-12-04', 'RCT R-3', [['310-0010', 20_000], ['405-0001', -20_000, SHARED]]),
  ...entry('JE-17', '2026-12-05', 'PV PV-6', [['360-0001', 15_000, SHARED], ['310-0010', -15_000]]),
  ...entry('JE-18', '2026-12-06', 'SETTLE S-1', [['310-0010', 19_800], ['901-0002', 200], ['326-0000', -20_000]]),
  ...entry('JE-19', '2026-12-07', 'SOPAY pay-3', [['326-0000', 7_700], ['301-0000', -7_700]]),
  ...entry('JE-22', '2026-12-08', 'PV PV-7', [['400-0000', 15_000], ['310-0010', -15_000]]),
  // The purchase invoices' own lines, from before the period: PI-1, and one AutoCount has as PI-0099, half of it paid
  // there. They moved no money.
  ...entry('JE-20', '2026-10-20', 'PI PI-1', [['651-0002', 25_000], ['901-0001', 5_000], ['400-0000', -30_000]]),
  ...entry('JE-21', '2026-10-21', 'ACJ PI-0099', [['651-0002', 30_000], ['901-0001', 2_000], ['651-0002', -2_000, { notes: 'Discount' }], ['400-0000', -30_000]]),
  // Not here: a draft, a reversal pair, another company, after the period.
  ...entry('JE-90', '2026-11-12', 'PV PV-90', [['901-0001', 1], ['310-0010', -1]], { posted: false }),
  ...entry('JE-91', '2026-11-12', 'PV PV-91', [['901-0001', 2], ['310-0010', -2]], { reversed: true, reversed_by_je: 'x' }),
  ...entry('JE-92', '2026-11-13', 'PV_REVERSAL PV-91', [['310-0010', 2], ['901-0001', -2]], { reversed_by_je: 'y' }),
  ...entry('JE-93', '2026-11-12', 'PV PV-93', [['901-0001', 4], ['310-0010', -4]], { company_id: 2 }),
  ...entry('JE-94', '2027-01-01', 'PV PV-94', [['901-0001', 8], ['310-0010', -8]]),
];
const bill = (invoice_id: string, line_no: number, debit_account_code: string, amount_sen: number, over: Row = {}): Row => ({ id: `${invoice_id}-${line_no}`, company_id: CO, invoice_id, debit_account_code, amount_sen, department: 'rental', sub_department_id: null, unit_id: null, project_id: null, description: null, ...over });
const paid = (pv_id: string, over: Row): Row => ({ id: `${pv_id}-${String(over.ap_invoice_id ?? over.pi_id)}`, company_id: CO, pv_id, pi_id: null, ap_invoice_id: null, applied_sen: null, from_advance: false, ...over });
const TABLES: Record<string, Row[]> = {
  accounts: ACCOUNTS, acc_sub_departments: SUBS, acc_report_layouts: [], acc_account_roles: [], v_gl_entries: LINES,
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
    bill('B-1', 1, '901-0001', 40_000, UNIT_2), bill('B-1', 2, '651-0001', 20_000, { sub_department_id: CLEANING, description: 'Mops' }),
    bill('B-2', 1, '651-0001', 10_000, { sub_department_id: MAINTENANCE }), bill('B-2', 2, '651-0002', 10_001, { department: 'supply', ...PROJECT }), bill('B-2', 3, '901-0001', 9_999, { department: 'shared' }),
  ],
  // A customer's payment by its receipt and its order, as people know it.
  mfg_sales_order_payments: [{ id: 'pay-2', company_id: CO, so_doc_no: 'SO-7', converted_from_so_doc_no: null }], acc_official_receipts: [{ payment_id: 'pay-2', or_number: 'OR-7', company_id: CO }],
  mfg_sales_orders: [{ doc_no: 'SO-7', debtor_name: 'MR ONE', company_id: CO }],
  purchase_invoices: [{ id: 'pi-1', company_id: CO, invoice_number: 'PI-1', autocount_pi_no: null }, { id: 'pi-2', company_id: CO, invoice_number: 'THEIR-7', autocount_pi_no: 'PI-0099' }],
};
const world = (over: Partial<typeof TABLES> = {}, missing: Record<string, string[]> = {}) => fakeSb({ ...TABLES, ...over } as Record<string, Row[]>, missing);
const report = (sb = world(), from = '2026-11-01', to = '2026-12-31') => moneyInOut(sb, CO, [CO], from, to);

/** The rows' figures over the period, a department's or every one's, as { row id: sen }. */
const figures = (r: MoneyInOut, part?: Part, month?: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const f of r.figures) if ((!part || f.part === part) && (!month || f.month === month)) out[f.row] = (out[f.row] ?? 0) + f.sen;
  return out;
};
const side = (rows: Record<string, number>, s: 'in' | 'out'): number => Object.entries(rows).reduce((sum, [id, sen]) => (id.startsWith(`${s}:`) ? sum + sen : sum), 0);
const ledgerBalance = (upTo: string): number => LINES
  .filter((l) => l.company_id === CO && l.posted && !l.reversed && !l.reversed_by_je && l.entry_date <= upTo && ACCOUNTS.find((a) => a.account_code === l.account_code)!.acc_money)
  .reduce((s, l) => s + l.debit_sen - l.credit_sen, 0);

describe('receipts and payments', () => {
  test('each entry on its side, its other lines at their own amounts', async () => {
    const r = await report();
    expect(figures(r, undefined, '2026-11')).toEqual({
      'in:customers/301-0000': 300_000, 'in:tradingIncome/551-0001': 200_000, 'in:fees/901-0002': -9_000, 'in:loans/460-0010': 5_000_000, 'in:costs/420-0010': 2_500,
      'out:expenses/901-0002': 100, 'out:deposits/330-0001': 40_000, 'out:accruals/410-0010': 700_000, 'out:taxation/491-0001': 5_000, 'out:assets/200-0001': 25_000,
      'out:income/551-0001': 60_000, 'out:other/390-0001': 1_000,
      // Petty cash 123.45, B-1's mops 200.00 and a third of B-2's line; B-1's software and B-2's.
      'out:costOfSales/651-0001': 12_345 + 20_000 + 3_333, 'out:costOfSales/651-0002': 3_334, 'out:expenses/901-0001': 40_000 + 3_333,
    });
    expect(figures(r, undefined, '2026-12')).toEqual({
      'in:loans/405-0001': 20_000, 'in:customers/326-0000': 20_000, 'in:fees/901-0002': -200, 'out:loans/360-0001': 15_000,
      // PI-1 whole; half of 300.00 less a 20.00 discount, and of 20.00.
      'out:costOfSales/651-0002': 25_000 + 15_000 - 1_000, 'out:expenses/901-0001': 5_000 + 1_000, 'out:suppliers/ahead': 5_000, 'out:suppliers/400-0000': 8_000 + 9_000,
    });
  });

  test("opening, less what went out, plus what came in, is the ledger's balance", async () => {
    const r = await report();
    const held = (month: string, at: 'openingSen' | 'closingSen'): number => r.accounts.reduce((s, a) => s + a.months[month]![at], 0);
    let balance = ledgerBalance('2026-10-31');
    for (const [month, end] of [['2026-11', '2026-11-30'], ['2026-12', '2026-12-31']] as const) {
      expect(held(month, 'openingSen')).toBe(balance);
      const f = figures(r, undefined, month);
      balance += side(f, 'in') - side(f, 'out');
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
      const f = figures(r, undefined, month);
      const sum = (key: 'inSen' | 'outSen'): number => r.accounts.reduce((s, a) => s + a.months[month]![key], 0);
      expect([sum('inSen'), sum('outSen')]).toEqual([side(f, 'in'), side(f, 'out')]);
    }
  });

  test('a correction posted as REV-<a document> on its own day shows neither, whoever it was tagged to', async () => {
    const receipt = (je: string, on: string, doc: string, way: 1 | -1, over: Row = {}) =>
      entry(je, on, `ACJ ${doc}`, [['310-0010', way * 99_000], ['901-0002', way * 1_000], ['301-0000', way * -100_000]], over);
    const twice = receipt('JE-95', '2026-11-20', 'OR-1', 1);
    const undone = await report(world({ v_gl_entries: [...LINES, ...twice, ...receipt('JE-96', '2026-11-20', 'REV-OR-1', -1, SHARED)] }));
    expect(undone).toEqual(await report());
    // One of another day, or for another amount, is an entry like any other: the balances have it on its day.
    const later = await report(world({ v_gl_entries: [...LINES, ...twice, ...receipt('JE-96', '2026-12-09', 'REV-OR-1', -1)] }));
    expect(figures(later, undefined, '2026-11')['in:customers/301-0000']).toBe(300_000 + 100_000);
    expect(figures(later, undefined, '2026-12')['out:customers/301-0000']).toBe(100_000);
    const part = await report(world({ v_gl_entries: [...LINES, ...twice, ...entry('JE-96', '2026-11-20', 'ACJ REV-OR-1', [['301-0000', 40_000], ['310-0010', -40_000]])] }));
    expect(figures(part)['out:customers/301-0000']).toBe(40_000);
  });

  test('the departments, Cleaning and Maintenance on their own, add up to the whole', async () => {
    const r = await report();
    expect(r.parts).toEqual(['rental', 'cleaning', 'maintenance', 'renovation', 'company']);
    expect(figures(r, 'cleaning')).toEqual({ 'out:costOfSales/651-0001': 32_345 });
    expect(figures(r, 'maintenance')).toEqual({ 'out:costOfSales/651-0001': 3_333 });
    expect(figures(r, 'company')).toMatchObject({ 'out:expenses/901-0001': 3_333, 'in:loans/460-0010': 5_000_000 });
    // PV-3's own line is Rental's; what B-2's supply line was for is Renovation's.
    expect(figures(r, 'renovation')).toMatchObject({ 'out:costOfSales/651-0002': 42_334, 'out:suppliers/ahead': 5_000 });
    const parts = r.parts.map((p) => figures(r, p));
    for (const s of ['in', 'out'] as const) expect(parts.reduce((sum, f) => sum + side(f, s), 0)).toBe(side(figures(r), s));
    // A ledger with no Maintenance team has no Maintenance: its lines are Rental's, as on the Profit and loss.
    const two = await report(world({ acc_sub_departments: SUBS.filter((s) => s.id !== MAINTENANCE) }));
    expect(two.parts).toEqual(['rental', 'cleaning', 'renovation', 'company']);
    expect(figures(two, 'rental')['out:costOfSales/651-0001']).toBe(3_333);
  });

  test('a bill for a unit a renovation team uses is Renovation’s, its line still Rental’s on paper', async () => {
    const used = await report(world({
      conts_own_use_units: [{ id: 'u-2', used_by: 'inhouse_reno' }], acc_sub_departments: [...SUBS, sub('sub-inhouse', 'In-house Reno', 0, { department: 'supply', fixed_key: 'theconts' })],
    }));
    const r = await report(), SOFTWARE = 'out:expenses/901-0001'; // B-1's 400.00 is for u-2
    expect(figures(used, 'rental')[SOFTWARE] ?? 0).toBe(figures(r, 'rental')[SOFTWARE]! - 40_000);
    expect(figures(used, 'renovation')[SOFTWARE]).toBe((figures(r, 'renovation')[SOFTWARE] ?? 0) + 40_000);
    expect(figures(used)).toEqual(figures(r));
  });

  test("groups in order, income and costs under the Profit and loss's own headings", async () => {
    const heading = { kind: 'category', id: 'c-1', label: 'Running the units', children: [{ kind: 'account', code: '651-0001' }] };
    const tree = { version: 1, blocks: { tradingIncome: [], costOfSales: [heading], otherIncome: [], expenses: [], taxation: [] } };
    const plain = await report();
    expect(plain.receipts.map((x) => `${'  '.repeat(x.depth - 1)}${x.label}`)).toEqual([
      'Customers', '  301-0000 · CUSTOMERS', '  326-0000 · CARD CLEARING', 'Trading income', '  551-0001 · STAYS',
      'Costs paid back', '  420-0010 · ACCRUED ELECTRICITY', 'Taken off before the money came in', '  901-0002 · CARD CHARGES',
      'Loans and related parties', '  405-0001 · OWING TO SISTER COMPANY', '  460-0010 · BANK LOAN',
    ]);
    expect(plain.payments.filter((x) => x.depth === 1).map((x) => x.label)).toEqual([
      'Cost of sales', 'Expenses', 'Salaries and other accruals', 'Suppliers, not split by cost', 'Income paid back or passed on', 'Deposits and advances', 'Assets bought', 'Taxation', 'Other', 'Loans and related parties',
    ]);
    expect(plain.payments.filter((x) => x.parent === 'out:suppliers').map((x) => [x.id, x.kind, x.label])).toEqual([
      ['out:suppliers/400-0000', 'row', '400-0000 · TRADE CREDITORS'], ['out:suppliers/ahead', 'row', 'Paid ahead, no bill yet'],
    ]);
    const own = await report(world({ acc_report_layouts: [{ report: 'pnl', tree, updated_at: null, updated_by: null }] }));
    expect(own.payments.filter((x) => x.id.startsWith('out:costOfSales')).map((x) => [x.depth, x.kind, x.label])).toEqual([
      [1, 'category', 'Cost of sales'], [2, 'category', 'Running the units'], [3, 'row', '651-0001 · CLEANING COSTS'], [2, 'unassigned', 'Unassigned'], [3, 'row', '651-0002 · TILES'],
    ]);
    // Every figure has its row, and every row but the headings its figure.
    const ids = new Set([...own.receipts, ...own.payments].filter((x) => x.kind === 'row').map((x) => x.id));
    expect(new Set(Object.keys(figures(own)))).toEqual(ids);
  });

  test("rent kept for a unit's owner is a group of its own, and rent that waits for its month is beside the rent", async () => {
    const sales = (code: string, name: string, over: Row = {}): Row => account(code, name, 'INCOME', 'SALES', { parent_code: '550-0000', ...over });
    const plain = await report();
    const r = await report(world({
      accounts: [...ACCOUNTS, sales('550-0000', 'RENTALS', { parent_code: null }), sales('550-0010', 'NIGHTS'), sales('550-0060', 'RENT'), sales('550-0070', 'LAUNDRY'),
        account('405-0004', 'KEPT FOR OWNERS', ...OWED), account('471-0000', 'RENT AHEAD', ...OWED)],
      v_gl_entries: [...LINES,
        ...entry('JE-30', '2026-11-03', 'RCT R-30', [['310-0010', 200_000], ['405-0004', -200_000, RENTAL]]),
        ...entry('JE-31', '2026-11-04', 'RCT R-31', [['310-0010', 270_000], ['471-0000', -150_000, RENTAL], ['550-0060', -80_000, RENTAL], ['550-0070', -10_000, RENTAL], ['550-0010', -30_000, RENTAL]]),
        // The month's entry makes the rent income: no money moves.
        ...entry('JE-32', '2026-11-30', 'R2R 2026-11', [['471-0000', 150_000, RENTAL], ['550-0060', -150_000, RENTAL]]),
        // The owner is paid by a voucher with no bill, and a tenant gets back rent paid ahead.
        ...entry('JE-33', '2026-12-04', 'PV PV-33', [['405-0004', 180_000, RENTAL], ['310-0010', -180_000, { party_name: 'OWNER ONE' }]]),
        ...entry('JE-34', '2026-12-05', 'PV PV-34', [['471-0000', 50_000, RENTAL], ['310-0010', -50_000]]),
      ],
    }));
    expect(figures(r)).toEqual({
      ...figures(plain), 'in:owners/405-0004': 200_000, 'out:owners/405-0004': 180_000, 'out:income/471-0000': 50_000,
      'in:tradingIncome/471-0000': 150_000, 'in:tradingIncome/550-0060': 80_000, 'in:tradingIncome/550-0070': 10_000, 'in:tradingIncome/550-0010': 30_000,
    });
    const labels = (rows: MoneyInOut['receipts'], from: string, to: string) => {
      const all = rows.map((x) => `${'  '.repeat(x.depth - 1)}${x.label}`);
      return all.slice(all.indexOf(from), all.indexOf(to));
    };
    expect(labels(r.receipts, 'Trading income', 'Costs paid back')).toEqual([
      'Trading income', '  RENTALS', '    550-0010 · NIGHTS', '    550-0060 · RENT', '    471-0000 · RENT AHEAD', '    550-0070 · LAUNDRY', '  551-0001 · STAYS',
      'Rent collected for owners', '  405-0004 · KEPT FOR OWNERS',
    ]);
    expect(labels(r.payments, 'Income paid back or passed on', 'Deposits and advances')).toEqual([
      'Income paid back or passed on', '  471-0000 · RENT AHEAD', '  551-0001 · STAYS', 'Rent passed on to owners', '  405-0004 · KEPT FOR OWNERS',
    ]);
  });
});

describe('the names under a row', () => {
  const names = (r: MoneyInOut, row: string, month?: string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const f of r.figures) if (f.row === row && (!month || f.month === month)) out[f.names.join(' > ')] = (out[f.names.join(' > ')] ?? 0) + f.sen;
    return out;
  };

  test('whose money it is and what it was for, on a customers or suppliers account', async () => {
    const more = await report(world({ v_gl_entries: [...LINES,
      // The same supplier, typed as the system has it, for two units on one voucher and for none.
      ...entry('JE-40', '2026-12-09', 'ACJ AC-2', [['400-0000', 4_000, { party_name: 'SUPPLIER TWO', ...UNIT_2 }], ['400-0000', 3_000, { party_name: 'SUPPLIER TWO', ...UNIT_1 }], ['400-0000', 500, { party_name: 'SUPPLIER TWO' }], ['310-0010', -7_500]]),
    ] }));
    // PV-5 says no supplier: its number is all there is.
    expect(names(more, 'out:suppliers/400-0000')).toEqual({ 'PV-5': 8_000, 'SUPPLIER TWO > TOWER A-1': 9_000 + 3_000, 'SUPPLIER TWO > TOWER A-2': 4_000, 'SUPPLIER TWO > No unit or project': 500 });
    expect(names(more, 'out:suppliers/ahead')).toEqual({ 'SUPPLIER TWO > No unit or project': 5_000 });
    expect(names(more, 'in:customers/301-0000')).toEqual({ 'MR ONE > No unit or project': 300_000 });
  });

  test('the unit or project on any other, else whom it went to, the words, the document', async () => {
    const r = await report();
    expect(names(r, 'in:tradingIncome/551-0001')).toEqual({ 'TOWER A-1': 200_000 });
    expect(r.buildings).toEqual({ 'TOWER A-1': 'TOWER', 'TOWER A-2': 'TOWER', 'HOUSE SEVEN': 'HOUSE' });
    expect(names(r, 'out:income/551-0001')).toEqual({ 'TOWER A-2': 60_000 });
    expect(names(r, 'out:accruals/410-0010')).toEqual({ STAFF: 700_000 });
    expect(names(r, 'in:fees/901-0002')).toEqual({ Fee: -9_000, 'S-1': -200 });
    // A bill's lines have their own unit or project, not the voucher's; one with neither goes by the supplier.
    expect(names(r, 'out:expenses/901-0001', '2026-11')).toEqual({ 'TOWER A-2': 40_000, 'SUPPLIER ONE': 3_333 });
    expect(names(r, 'out:costOfSales/651-0002')).toEqual({ 'HOUSE SEVEN': 3_334, 'SUPPLIER TWO': 25_000, Discount: -1_000, 'PV-7': 15_000 });
    expect(names(r, 'out:costOfSales/651-0001')).toEqual({ 'C-1': 12_345, 'SUPPLIER ONE': 23_333 });
  });

  test('a unit let under two listings is one name, and its entries say which of the two', async () => {
    const listed = (id: string, unit_code: string, main_unit_code: string | null): Row => ({ id, building: 'TOWER', unit_code, unit_number: null, main_unit_code });
    const two = () => world({
      // A-3's first listing has nothing in the period. A-4 (2) has another owner: main_unit_code is null, as the view says it.
      conts_units: [...TABLES.conts_units!, listed('u-1b', 'A-1 (2)', 'A-1'), listed('u-3b', 'A-3 (2)', 'A-3'), listed('u-4b', 'A-4 (2)', null)],
      v_gl_entries: [...LINES,
        ...entry('JE-50', '2026-11-20', 'ABNB P-2', [['310-0010', 95_000], ['551-0001', -70_000, { ...RENTAL, unit_id: 'u-1b' }], ['551-0001', -20_000, { ...RENTAL, unit_id: 'u-3b' }], ['551-0001', -5_000, { ...RENTAL, unit_id: 'u-4b' }]]),
        ...entry('JE-51', '2026-11-21', 'ACJ AC-3', [['400-0000', 6_000, { party_name: 'SUPPLIER TWO', unit_id: 'u-1b' }], ['310-0010', -6_000]]),
      ],
    });
    const r = await report(two());
    const STAYS = 'in:tradingIncome/551-0001';
    expect(names(r, STAYS, '2026-11')).toEqual({ 'TOWER A-1': 200_000 + 70_000, 'TOWER A-3': 20_000, 'TOWER A-4 (2)': 5_000 });
    expect(figures(r)[STAYS]).toBe(figures(await report())[STAYS]! + 95_000);
    // Under a supplier too; and each name there is has its building.
    expect(names(r, 'out:suppliers/400-0000')).toMatchObject({ 'SUPPLIER TWO > TOWER A-1': 9_000 + 6_000 });
    expect(r.buildings).toMatchObject({ 'TOWER A-1': 'TOWER', 'TOWER A-3': 'TOWER', 'TOWER A-4 (2)': 'TOWER' });
    const own = (await moneyEntries(two(), CO, [CO], '2026-11-01', '2026-12-31', null, STAYS)).filter((e) => e.names[0] === 'TOWER A-1');
    expect(own.map((e) => [e.jeNo, e.place, e.amountSen])).toEqual([['JE-04', 'TOWER A-1', 200_000], ['JE-50', 'TOWER A-1 (2)', 70_000]]);
  });
});

describe('the arithmetic', () => {
  test('a part payment over the lines of a bill, to the sen', () => {
    const lines = [{ sen: 10_000, id: 'a' }, { sen: 10_001, id: 'b' }, { sen: 9_999, id: 'c' }];
    expect(shareOver(10_000, lines).map((l) => l.sen)).toEqual([3_333, 3_334, 3_333]);
    expect(shareOver(30_000, lines)).toEqual(lines);
    expect(shareOver(1, lines)).toEqual([{ sen: 1, id: 'b' }]);
    expect(shareOver(5_000, [])).toEqual([]);
  });

  test('what an entry did to each account: the outside money on those that moved its way, the largest first', () => {
    const moves = (...nets: Array<[string, number]>) => Object.fromEntries([...movesOf(new Map(nets))].map(([code, m]) => [code, [m.outsideSen, m.betweenSen]]));
    expect(moves(['a', 100], ['b', -100])).toEqual({ a: [0, 100], b: [0, -100] });
    expect(moves(['a', 500], ['b', -200])).toEqual({ a: [300, 200], b: [0, -200] });
    expect(moves(['a', -50], ['b', -30], ['c', 60])).toEqual({ a: [-20, -30], b: [0, -30], c: [0, 60] });
    expect(moves(['a', 70])).toEqual({ a: [70, 0] });
  });
});

describe("an account's own lines", () => {
  const entries = (row: string, part: Part | null = null, from = '2026-11-01', to = '2026-12-31') => moneyEntries(world(), CO, [CO], from, to, part, row);

  test('say when, what for, whose, and which bank or cash account moved', async () => {
    expect(await entries('out:costOfSales/651-0001', 'cleaning')).toEqual([
      { jeNo: 'JE-11', entryDate: '2026-11-10', sourceType: 'CLM', sourceDocNo: 'C-1', reference: 'C-1', names: ['C-1'], who: null, place: null, note: null, bank: 'PETTY CASH', amountSen: 12_345 },
      { jeNo: 'JE-12', entryDate: '2026-11-11', sourceType: 'PV', sourceDocNo: 'PV-3', reference: 'PV-3', names: ['SUPPLIER ONE'], who: null, place: null, note: 'Mops', bank: 'BANK ONE', amountSen: 20_000 },
    ]);
    expect((await entries('in:customers/301-0000'))[0]).toMatchObject({ reference: 'OR-7 · SO-7', names: ['MR ONE', 'No unit or project'], who: null });
    // Whom a payment went to is on its bank line when the line itself does not say; a name that says it already is enough.
    expect((await entries('out:accruals/410-0010'))[0]).toMatchObject({ names: ['STAFF'], who: null, amountSen: 700_000 });
    expect((await entries('out:deposits/330-0001'))[0]).toMatchObject({ names: ['STAFF'], place: null });
    expect((await entries('out:expenses/901-0001'))[0]).toMatchObject({ names: ['TOWER A-2'], who: 'SUPPLIER ONE', place: 'TOWER A-2' });
    // AutoCount's is in the bank line's words, less the identity number; its own line only names the bank.
    expect((await entries('out:suppliers/400-0000')).at(-1)).toMatchObject({ jeNo: 'JE-15', names: ['SUPPLIER TWO', 'TOWER A-1'], place: 'TOWER A-1', note: null });
    // A charge on a move between two accounts left the one that paid it.
    expect((await entries('out:expenses/901-0002'))[0]).toMatchObject({ jeNo: 'JE-06', bank: 'BANK ONE', amountSen: 100 });
    expect(await entries('out:suppliers/ahead')).toMatchObject([{ jeNo: 'JE-13', names: ['SUPPLIER TWO', 'No unit or project'], amountSen: 5_000 }]);
    expect(await entries('out:suppliers/ahead', null, '2026-11-01', '2026-11-30')).toEqual([]);
  });

  test("add up to the account's figure, name by name", async () => {
    const r = await report();
    const left = new Map<string, number>();
    const add = (row: string, names: string[], sen: number) => { const id = JSON.stringify([row, names]); left.set(id, (left.get(id) ?? 0) + sen); };
    for (const { id } of [...r.receipts, ...r.payments].filter((x) => x.kind === 'row')) for (const e of await entries(id)) add(id, e.names, e.amountSen);
    expect(left.size).toBeGreaterThan(20);
    for (const f of r.figures) add(f.row, f.names, -f.sen);
    expect([...left].filter(([, sen]) => sen !== 0)).toEqual([]);
  });
});

describe('who reads it', () => {
  const app = (perms: string[], missing: Record<string, string[]> = {}) => {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('houzsUser' as never, { name: 'x', email: 'a@b.c', permissions_set: new Set(perms) } as never);
      c.set('supabase' as never, world({}, missing) as never);
      c.set('companyId' as never, CO as never);
      c.set('allowedCompanyIds' as never, [CO] as never);
      await next();
    });
    a.get('/r', moneyInOutHandler as never);
    a.get('/e', moneyEntriesHandler as never);
    return async (path: string): Promise<[number, Record<string, unknown>]> => { const res = await a.request(path); return [res.status, await res.json() as Record<string, unknown>]; };
  };
  const BOOKS = ['scm.payment_voucher.post'];
  const PERIOD = 'from=2026-11-01&to=2026-11-30';

  test("the statements' key, a period of whole days, and an account of the report", async () => {
    for (const path of ['/r', '/e']) {
      expect((await app([])(`${path}?${PERIOD}`))[0]).toBe(403);
      expect((await app(BOOKS)(`${path}?from=2026-11&to=2026-11-30`))[0]).toBe(400);
    }
    const [status, body] = await app(BOOKS)(`/r?${PERIOD}`);
    expect([status, (body as unknown as MoneyInOut).parts.length]).toEqual([200, 5]);
    expect((await app(BOOKS)(`/e?${PERIOD}&view=overall&row=out:taxation/491-0001`))[1]).toMatchObject({ entries: [{ jeNo: 'JE-08', amountSen: 5_000 }] });
    expect((await app(BOOKS)(`/e?${PERIOD}&view=rental&row=out:taxation/491-0001`))[1]).toEqual({ entries: [] });
    for (const query of ['view=overall', 'view=nowhere&row=out:taxation']) expect((await app(BOOKS)(`/e?${PERIOD}&${query}`))[0]).toBe(400);
  });

  test('a read that fails is said, never a smaller figure', async () => {
    for (const missing of [{ v_gl_entries: ['department'] }, { ap_invoice_lines: ['sub_department_id'] }, { pv_allocations: ['applied_sen'] }, { accounts: ['acc_money'] }, { conts_units: ['building'] }, { conts_units: ['main_unit_code'] }, { projects: ['building'] }]) {
      const [status, body] = await app(BOOKS, missing)(`/r?${PERIOD}`);
      expect([status, String(body.message)]).toEqual([500, expect.stringMatching(/^Receipts and payments could not be read: /)]);
    }
  });
});
