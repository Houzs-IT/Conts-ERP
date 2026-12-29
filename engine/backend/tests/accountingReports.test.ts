// The standard statements (GL redesign item 6, classified by SECTION since
// 2026-09-06). Pinned:
//   • the P&L reads the chart's sections — SALES + SALES ADJUSTMENTS above the
//     line, COST OF GOODS SOLD as cost of sales (the month-close 620 pair
//     INCLUDED — that is what makes gross profit read purchases + opening −
//     closing), OTHER INCOMES below gross, EXPENSES, then TAXATION under a
//     profit-before-tax line; the section wins over the code and the tree;
//   • a row the chart has not sectioned takes the default shelf for its
//     type — the migration's own rule, one home;
//   • reversed/unposted lines never count — and a reversal PAIR is nothing in
//     either month: the contra dated later is not that month's movement
//     (docs/bugs/0923);
//   • the balance sheet balances THROUGH current earnings, and its self-check
//     is zero on a clean ledger;
//   • bad dates are 400 sentences;
//   • the P&L hands the same figures back on the report's layout — the
//     chart's own tree when nothing is stored — with % of sales on every line
//     (docs/bugs/0911; the layout routes themselves: reportLayouts.test.ts);
//   • 2026-09-21: the stock lines come from the STOCK ENGINE as of the date,
//     not from the month-close pair in the GL — Opening stock as of the day
//     before the range, Closing stock as of its last day, one line per bucket
//     (customer / display / service), the GL's own 330 / 600 / 620 lines set
//     aside; the balance sheet's stock the same way, its earnings adjusted so
//     the self-check still reads zero; a closing the ledger has not booked
//     yet (the open month, a mid-month date) is flagged provisional.

import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { pnlReport, balanceSheetReport, readWindows } from '../src/scm/routes/accounting-reports';

const CO = 2;

const ACCOUNTS: Row[] = [
  { company_id: CO, account_code: '310-0010', account_name: 'BANK', account_type: 'ASSET', parent_code: null, section: 'CURRENT ASSETS' },
  { company_id: CO, account_code: '330-0000', account_name: 'STOCK', account_type: 'ASSET', parent_code: null, section: 'CURRENT ASSETS' },
  { company_id: CO, account_code: '400-0000', account_name: 'AP', account_type: 'LIABILITY', parent_code: null, section: 'CURRENT LIABILITIES' },
  { company_id: CO, account_code: '501-0000', account_name: 'SALES', account_type: 'INCOME', parent_code: null, section: 'SALES' },
  { company_id: CO, account_code: '700-0000', account_name: 'Other Income', account_type: 'INCOME', parent_code: null, section: 'OTHER INCOMES' },
  { company_id: CO, account_code: '590-0000', account_name: 'RENT RECEIVED', account_type: 'INCOME', parent_code: '700-0000', section: 'OTHER INCOMES' },
  /* NOT under 700 — the SECTION alone puts it below gross profit. */
  { company_id: CO, account_code: '530-0000', account_name: 'COMMISSION RECEIVED', account_type: 'INCOME', parent_code: null, section: 'OTHER INCOMES' },
  { company_id: CO, account_code: '601-0003', account_name: 'PURCHASE OF SOFA', account_type: 'EXPENSE', parent_code: null, section: 'COST OF GOODS SOLD' },
  /* Older than the migration: NO section — the default shelf for a 6xx EXPENSE is cost of goods sold. */
  { company_id: CO, account_code: '615-0000', account_name: 'CARRIAGE INWARDS', account_type: 'EXPENSE', parent_code: null, section: null },
  { company_id: CO, account_code: '620-0000', account_name: 'STOCKS AT END', account_type: 'EXPENSE', parent_code: null, section: 'COST OF GOODS SOLD' },
  { company_id: CO, account_code: '600-0000', account_name: 'STOCKS AT BEGINNING', account_type: 'EXPENSE', parent_code: null, section: 'COST OF GOODS SOLD' },
  /* The bucket children the seed opens (2026-09-21): the engine's lines sit under their parents on the chart's tree. */
  ...['CUSTOMER', 'DISPLAY', 'SERVICE'].flatMap((b, i) => [
    { company_id: CO, account_code: `330-000${i + 1}`, account_name: `STOCK - ${b}`, account_type: 'ASSET', parent_code: '330-0000', section: 'CURRENT ASSETS' },
    { company_id: CO, account_code: `600-000${i + 1}`, account_name: `STOCKS AT THE BEGINNING OF YEAR - ${b}`, account_type: 'EXPENSE', parent_code: '600-0000', section: 'COST OF GOODS SOLD' },
    { company_id: CO, account_code: `620-000${i + 1}`, account_name: `STOCKS AT THE END OF YEAR - ${b}`, account_type: 'EXPENSE', parent_code: '620-0000', section: 'COST OF GOODS SOLD' },
  ]),
  { company_id: CO, account_code: '900-A001', account_name: 'ADVERT', account_type: 'EXPENSE', parent_code: '900-0000', section: 'EXPENSES' },
  { company_id: CO, account_code: '950-0000', account_name: 'TAXATION', account_type: 'EXPENSE', parent_code: null, section: 'TAXATION' },
];

const gl = (code: string, type: string, dr: number, cr: number, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_type: type,
  account_name: code, debit_sen: dr, credit_sen: cr,
  entry_date: '2026-08-15', posted: true, reversed: false, ...over,
});

/* The stock engine's side of the same month: RM100 of goods received on 10 August
   into no particular warehouse (= customer stock), the GL pair above being what
   the close booked for it. The reports read THIS for the stock lines. */
const MOVES: Row[] = [
  { company_id: CO, movement_type: 'IN', qty: 1, total_cost_sen: 10_000, movement_date: '2026-08-10', created_at: '2026-08-10T02:00:00Z', item_code: 'SOFA-1', warehouse_id: null },
];

function harness(glRows: Row[], moves: Row[] = MOVES, warehouses: Row[] = []) {
  const sb = fakeSb({
    v_gl_entries: glRows, accounts: ACCOUNTS.map((r) => ({ ...r })), acc_report_layouts: [],
    inventory_movements: moves.map((r) => ({ ...r })), warehouses: warehouses.map((r) => ({ ...r })), acc_account_roles: [], journal_entries: [],
  });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('houzsUser' as never, { name: 'T', permissions_set: ['scm.payment_voucher.post'] } as never);
    c.set('allowedCompanyIds' as never, [CO] as never);
    c.set('companies' as never, [{ id: CO, code: '2990', name: '2990 Home' }] as never);
    await next();
  });
  app.get('/accounting/reports/pnl', pnlReport as never);
  app.get('/accounting/reports/balance-sheet', balanceSheetReport as never);
  return { app, sb };
}

/* One trading month in miniature: RM1,000 sale, RM600 purchases + RM10
   carriage (unsectioned row), RM100 closing stock (the month-close pair),
   RM50 rent received under 700 and RM20 commission NOT under 700 (section
   says other income), RM120 advertising, RM30 tax — plus a REVERSED line and
   an unposted draft that must not count. */
const WORLD: Row[] = [
  gl('501-0000', 'INCOME', 0, 100_000),
  gl('310-0010', 'ASSET', 100_000, 0),
  gl('601-0003', 'EXPENSE', 60_000, 0),
  gl('400-0000', 'LIABILITY', 0, 60_000),
  gl('615-0000', 'EXPENSE', 1_000, 0),
  gl('310-0010', 'ASSET', 0, 1_000),
  gl('330-0000', 'ASSET', 10_000, 0, { entry_date: '2026-08-31' }),   // closing stock pair
  gl('620-0000', 'EXPENSE', 0, 10_000, { entry_date: '2026-08-31' }),
  gl('590-0000', 'INCOME', 0, 5_000),
  gl('310-0010', 'ASSET', 5_000, 0),
  gl('530-0000', 'INCOME', 0, 2_000),
  gl('310-0010', 'ASSET', 2_000, 0),
  gl('900-A001', 'EXPENSE', 12_000, 0),
  gl('310-0010', 'ASSET', 0, 12_000),
  gl('950-0000', 'EXPENSE', 3_000, 0),
  gl('310-0010', 'ASSET', 0, 3_000),
  gl('501-0000', 'INCOME', 0, 999_999, { reversed: true }),
  gl('501-0000', 'INCOME', 0, 888_888, { posted: false }),
];

type Line = { code: string; section: string; amountSen: number };

/* An RM 1,610 sale keyed twice on 15 August: the original flagged reversed and
   pointing at its contra, the contra dated 15 September pointing back (the
   shape acc/engine.ts reverseJournal writes). Owner 2026-09-15 (docs/bugs/
   0923): 照理就是对冲掉，所以都不应该显示 — neither side is a movement of any month. */
const PAIR: Row[] = [
  gl('501-0000', 'INCOME', 0, 161_000, { reversed: true, reversed_by_je: 'je-contra' }),
  gl('310-0010', 'ASSET', 161_000, 0, { reversed: true, reversed_by_je: 'je-contra' }),
  gl('501-0000', 'INCOME', 161_000, 0, { entry_date: '2026-09-15', reversed_by_je: 'je-original' }),
  gl('310-0010', 'ASSET', 0, 161_000, { entry_date: '2026-09-15', reversed_by_je: 'je-original' }),
];

describe('GET /accounting/reports/pnl', () => {
  test('bad range is a 400', async () => {
    const { app } = harness([]);
    expect((await app.request('/accounting/reports/pnl?from=x&to=y')).status).toBe(400);
  });

  test('classifies by SECTION and the arithmetic holds down to net after tax', async () => {
    const { app } = harness(WORLD);
    const res = await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31');
    expect(res.status).toBe(200);
    const b = await res.json() as {
      tradingIncome: Line[]; costOfSales: Line[]; otherIncome: Line[]; expenses: Line[]; taxation: Line[];
      totals: Record<string, number>;
    };
    expect(b.tradingIncome.map((l) => [l.code, l.amountSen])).toEqual([['501-0000', 100_000]]);
    /* 615 has NO stored section — the default shelf for a 6xx EXPENSE; the
       closing stock is the ENGINE's RM100 as of 31 August on the customer
       bucket's account (the GL's own 620-0000 line is set aside), a CREDIT
       that reduces cost of sales — purchases + opening − closing. */
    expect(b.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['601-0003', 60_000], ['615-0000', 1_000], ['620-0001', -10_000]]);
    expect(b.costOfSales.map((l) => l.section)).toEqual(['COST OF GOODS SOLD', 'COST OF GOODS SOLD', 'COST OF GOODS SOLD']);
    expect(b.costOfSales.find((l) => l.code === '620-0001')).toMatchObject({ name: 'STOCKS AT THE END OF YEAR - CUSTOMER' });
    /* 530 sits at the root, not under 700 — its SECTION is what files it here. */
    expect(b.otherIncome.map((l) => l.code)).toEqual(['530-0000', '590-0000']);
    expect(b.expenses.map((l) => l.code)).toEqual(['900-A001']);
    expect(b.taxation.map((l) => [l.code, l.amountSen])).toEqual([['950-0000', 3_000]]);
    expect(b.totals).toMatchObject({
      tradingIncomeSen: 100_000,
      costOfSalesSen: 51_000,
      grossProfitSen: 49_000,
      otherIncomeSen: 7_000,
      expensesSen: 12_000,
      profitBeforeTaxSen: 44_000,
      taxationSen: 3_000,
      netProfitSen: 41_000,
    });
  });

  test('hands the same figures back on the layout — the chart\'s tree, % of sales on every line, totals unchanged', async () => {
    const { app } = harness(WORLD);
    const res = await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31');
    type Laid = { kind: string; label: string; amountSen: number; pct: number | null; children: Laid[] };
    const b = await res.json() as { layout: { stored: boolean; baseSen: number; tradingIncome: Laid[]; costOfSales: Laid[]; otherIncome: Laid[]; expenses: Laid[]; taxation: Laid[] }; totals: Record<string, number> };
    const flat = (nodes: Laid[]): unknown[] => nodes.map((n) => [n.label, n.amountSen, n.pct, ...(n.children.length > 0 ? [flat(n.children)] : [])]);
    expect(b.layout.stored).toBe(false);
    expect(b.layout.baseSen).toBe(100_000);
    /* Two sections in the block → a category per section; 700-0000 is a header → a category with a subtotal. */
    expect(flat(b.layout.tradingIncome)).toEqual([['SALES', 100_000, 100, [['501-0000 · 501-0000', 100_000, 100]]]]);
    expect(flat(b.layout.otherIncome)).toEqual([['OTHER INCOMES', 7_000, 7, [
      ['530-0000 · 530-0000', 2_000, 2],
      ['Other Income', 5_000, 5, [['590-0000 · 590-0000', 5_000, 5]]],
    ]]]);
    /* 900-A001's header (900-0000) is not on this chart → it is a root line. */
    expect(flat(b.layout.expenses)).toEqual([['900-A001 · 900-A001', 12_000, 12]]);
    /* The closing stock sits under its parent header on the chart's tree. */
    expect(flat(b.layout.costOfSales)).toEqual([['601-0003 · 601-0003', 60_000, 60], ['615-0000 · 615-0000', 1_000, 1], ['STOCKS AT END', -10_000, -10, [['620-0001 · STOCKS AT THE END OF YEAR - CUSTOMER', -10_000, -10]]]]);
    for (const [block, key] of [['costOfSales', 'costOfSalesSen'], ['expenses', 'expensesSen'], ['otherIncome', 'otherIncomeSen'], ['taxation', 'taxationSen']] as const) {
      expect(b.layout[block].reduce((s, n) => s + n.amountSen, 0)).toBe(b.totals[key]);
    }
  });
});

describe('a reversal pair is nothing in either month (docs/bugs/0923)', () => {
  test('the P&L: the September contra is not September\'s sales, and August keeps no trace of the original', async () => {
    const { app } = harness([...WORLD, ...PAIR]);
    const sep = await (await app.request('/accounting/reports/pnl?from=2026-09-01&to=2026-09-30')).json() as { tradingIncome: Line[]; totals: Record<string, number> };
    expect(sep.tradingIncome).toEqual([]);
    expect(sep.totals.tradingIncomeSen).toBe(0);
    expect(sep.totals.netProfitSen).toBe(0);
    const aug = await (await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31')).json() as { tradingIncome: Line[]; totals: Record<string, number> };
    expect(aug.tradingIncome.map((l) => [l.code, l.amountSen])).toEqual([['501-0000', 100_000]]);
    expect(aug.totals.netProfitSen).toBe(41_000);
  });

  test('the balance sheet as at 30 September carries neither leg on the bank', async () => {
    const { app } = harness([...WORLD, ...PAIR]);
    const b = await (await app.request('/accounting/reports/balance-sheet?asOf=2026-09-30')).json() as { assets: Line[]; totals: Record<string, number> };
    expect(b.assets.map((l) => [l.code, l.amountSen])).toEqual([['310-0010', 91_000], ['330-0001', 10_000]]);
    expect(b.totals).toMatchObject({ assetsSen: 101_000, earningsSen: 41_000, checkSen: 0 });
  });
});

/* Year to date (finance, 21 Dec 2026): paginateAll stops at 50,000 lines and says nothing, and a year of the ledger is more. */
describe('a long period is read month by month', () => {
  test('its months, whole, from the day it starts to the day it ends; 24 pieces at most', () => {
    expect(readWindows('2026-09-15', '2026-11-20')).toEqual([
      { from: '2026-09-15', to: '2026-09-30' }, { from: '2026-10-01', to: '2026-10-31' }, { from: '2026-11-01', to: '2026-11-20' },
    ]);
    expect(readWindows('2026-12-01', '2027-02-28').map((w) => w.to)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28']);
    expect(readWindows('2026-11-01', '2026-11-30')).toEqual([{ from: '2026-11-01', to: '2026-11-30' }]);
    expect(readWindows(null, '2026-11-30')).toEqual([{ from: null, to: '2026-11-30' }]);
    expect(readWindows('2026-11-30', '2026-11-01')).toEqual([{ from: '2026-11-30', to: '2026-11-01' }]);
    const decade = readWindows('2020-01-01', '2029-12-31');
    expect(decade).toHaveLength(24);
    expect(decade.slice(0, 2)).toEqual([{ from: '2020-01-01', to: '2020-05-31' }, { from: '2020-06-01', to: '2020-10-31' }]);
    expect(decade.at(-1)).toEqual({ from: '2029-08-01', to: '2029-12-31' });
  });

  test('more than 50,000 lines are all counted', async () => {
    const months = ['2026-06-10', '2026-07-10', '2026-08-10'];
    const { app } = harness(Array.from({ length: 51_000 }, (_, i) => gl('501-0000', 'INCOME', 0, 100, { entry_date: months[i % 3]! })), []);
    const b = await (await app.request('/accounting/reports/pnl?from=2026-06-01&to=2026-08-31')).json() as { totals: Record<string, number> };
    expect(b.totals.tradingIncomeSen).toBe(5_100_000);
  });
});

describe('the stock lines read the engine as of the date (owner 2026-09-21: 报表选 8月31号就应该显示当时 stock 拥有的 amount)', () => {
  test('a range that starts after goods arrived opens on them and closes on what is left; the buckets each print their own line; the month-close pair in the GL never counts twice', async () => {
    const { app } = harness(WORLD, [
      ...MOVES,                                                                                                                  // customer 100.00 on 10 Aug
      { company_id: CO, movement_type: 'IN', qty: 1, total_cost_sen: 3_000, movement_date: '2026-08-20', created_at: '2026-08-20T02:00:00Z', item_code: 'MAT-1', warehouse_id: 'wh-show' },   // display 30.00
      { company_id: CO, movement_type: 'OUT', qty: 1, total_cost_sen: 2_500, movement_date: '2026-09-05', created_at: '2026-09-05T02:00:00Z', item_code: 'SOFA-1', warehouse_id: null },     // customer −25.00 in Sept
    ], [{ id: 'wh-show', company_id: CO, type: 'showroom', stock_bucket: null }]);
    /* September: opening = the engine as of 31 Aug (customer 100, display 30), closing = as of 30 Sept (customer 75, display 30). */
    const sep = await (await app.request('/accounting/reports/pnl?from=2026-09-01&to=2026-09-30')).json() as { costOfSales: Line[]; totals: Record<string, number>; stock: { closingProvisional: boolean; asOf: string } };
    expect(sep.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['600-0001', 10_000], ['600-0002', 3_000], ['620-0001', -7_500], ['620-0002', -3_000]]);
    expect(sep.totals.costOfSalesSen).toBe(2_500);
    /* No closing entry on file for September in this world: provisional. */
    expect(sep.stock).toEqual({ closingProvisional: true, asOf: '2026-09-30' });
    /* A mid-month date is always provisional, and reads the engine that day. */
    const mid = await (await app.request('/accounting/reports/pnl?from=2026-09-01&to=2026-09-21')).json() as { costOfSales: Line[]; stock: { closingProvisional: boolean } };
    expect(mid.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['600-0001', 10_000], ['600-0002', 3_000], ['620-0001', -7_500], ['620-0002', -3_000]]);
    expect(mid.stock.closingProvisional).toBe(true);
    /* August: no opening (nothing before 1 Aug), closing = both buckets. */
    const aug = await (await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31')).json() as { costOfSales: Line[]; totals: Record<string, number> };
    expect(aug.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['601-0003', 60_000], ['615-0000', 1_000], ['620-0001', -10_000], ['620-0002', -3_000]]);
    expect(aug.totals.costOfSalesSen).toBe(48_000);
    /* The balance sheet as at 30 Sept: stock 75 + 30 on the buckets' accounts; the self-check still reads zero. */
    const bs = await (await app.request('/accounting/reports/balance-sheet?asOf=2026-09-30')).json() as { assets: Line[]; totals: Record<string, number> };
    expect(bs.assets.map((l) => [l.code, l.amountSen])).toEqual([['310-0010', 91_000], ['330-0001', 7_500], ['330-0002', 3_000]]);
    expect(bs.totals.checkSen).toBe(0);
    expect(bs.totals.assetsSen).toBe(101_500);
  });

  test('a closing the ledger has booked is not provisional', async () => {
    const { app, sb } = harness(WORLD);
    sb.tables.journal_entries.push({ id: 'je-adj', company_id: CO, source_type: 'STOCKADJ', source_doc_no: `STOCKADJ-${CO}-2026-08`, reversed: false, je_no: '2990-JE-2608-0099', total_debit_sen: 10_000 });
    const aug = await (await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31')).json() as { stock: { closingProvisional: boolean; asOf: string } };
    expect(aug.stock).toEqual({ closingProvisional: false, asOf: '2026-08-31' });
  });
});

describe('GET /accounting/reports/balance-sheet', () => {
  test('balances through current earnings — the self-check reads zero — and every line names its section', async () => {
    const { app } = harness(WORLD);
    const res = await app.request('/accounting/reports/balance-sheet?asOf=2026-08-31');
    expect(res.status).toBe(200);
    const b = await res.json() as { totals: Record<string, number>; assets: Line[]; liabilities: Line[] };
    // Bank 100k − 1k + 5k + 2k − 12k − 3k = 91k; stock 10k — the engine's, on the customer bucket's account.
    expect(b.assets.map((l) => [l.code, l.amountSen])).toEqual([['310-0010', 91_000], ['330-0001', 10_000]]);
    expect(b.assets.find((l) => l.code === '330-0001')).toMatchObject({ name: 'STOCK - CUSTOMER' });
    expect(b.assets.map((l) => l.section)).toEqual(['CURRENT ASSETS', 'CURRENT ASSETS']);
    expect(b.liabilities.map((l) => [l.code, l.section])).toEqual([['400-0000', 'CURRENT LIABILITIES']]);
    expect(b.totals).toMatchObject({
      assetsSen: 101_000,
      liabilitiesSen: 60_000,
      equitySen: 0,
      earningsSen: 41_000,
      checkSen: 0,
    });
  });

  test('hands the same figures back on the layout — a section layer, % of TOTAL ASSETS on every line of both sides (docs/bugs/0912)', async () => {
    const { app } = harness(WORLD);
    type Laid = { kind: string; label: string; amountSen: number; pct: number | null; children: Laid[] };
    const b = await (await app.request('/accounting/reports/balance-sheet?asOf=2026-08-31')).json() as { layout: { stored: boolean; baseSen: number; assets: Laid[]; liabilities: Laid[]; equity: Laid[] } };
    const flat = (nodes: Laid[]): unknown[] => nodes.map((n) => [n.label, n.amountSen, n.pct, ...(n.children.length > 0 ? [flat(n.children)] : [])]);
    expect(b.layout.stored).toBe(false);
    expect(b.layout.baseSen).toBe(101_000);
    expect(flat(b.layout.assets)).toEqual([['CURRENT ASSETS', 101_000, 100, [['310-0010 · 310-0010', 91_000, 90.1], ['STOCK', 10_000, 9.9, [['330-0001 · STOCK - CUSTOMER', 10_000, 9.9]]]]]]);
    /* The liability's % is of total assets too — 60,000 / 101,000. */
    expect(flat(b.layout.liabilities)).toEqual([['CURRENT LIABILITIES', 60_000, 59.4, [['400-0000 · 400-0000', 60_000, 59.4]]]]);
    expect(b.layout.equity).toEqual([]);
  });
});

/* By department (Conts, finance phase 1, spec 3.5): the P&L reads only the chosen department's lines. Stock is the
   supply chain's: a Rental or Shared P&L carries no stock lines. */
describe('the P&L by department', () => {
  const DEPT: Row[] = [
    gl('501-0000', 'INCOME', 0, 100_000, { department: 'supply' }),
    gl('310-0010', 'ASSET', 100_000, 0, { department: 'supply' }),
    gl('590-0000', 'INCOME', 0, 150_000, { department: 'rental' }),
    gl('310-0010', 'ASSET', 150_000, 0, { department: 'rental' }),
    gl('900-A001', 'EXPENSE', 12_000, 0, { department: 'shared' }),
    gl('310-0010', 'ASSET', 0, 12_000, { department: 'shared' }),
  ];
  type Pnl = { tradingIncome: Line[]; otherIncome: Line[]; costOfSales: Line[]; expenses: Line[]; totals: Record<string, number> };
  const pnl = async (app: Hono, dep: string) =>
    (await app.request(`/accounting/reports/pnl?from=2026-08-01&to=2026-08-31&department=${dep}`)).json() as Promise<Pnl>;

  test('the profit and loss counts only the chosen department', async () => {
    const { app } = harness(DEPT);
    const rental = await pnl(app, 'rental');
    expect(rental.otherIncome.map((l) => [l.code, l.amountSen])).toEqual([['590-0000', 150_000]]);
    expect(rental.tradingIncome).toEqual([]);
    expect(rental.expenses).toEqual([]);
    expect(rental.costOfSales).toEqual([]);
    expect(rental.totals.netProfitSen).toBe(150_000);
    const shared = await pnl(app, 'shared');
    expect(shared.expenses.map((l) => [l.code, l.amountSen])).toEqual([['900-A001', 12_000]]);
    expect(shared.costOfSales).toEqual([]);
    const supply = await pnl(app, 'supply');
    expect(supply.tradingIncome.map((l) => [l.code, l.amountSen])).toEqual([['501-0000', 100_000]]);
    expect(supply.costOfSales.map((l) => l.code)).toEqual(['620-0001']);   // the stock engine's closing stock stays with the supply chain
  });

  test('no department is the whole company, as before; an unknown one is a 400', async () => {
    const { app } = harness(DEPT);
    const all = await (await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31')).json() as Pnl;
    expect(all.totals.netProfitSen).toBe(100_000 + 150_000 - 12_000 + 10_000);
    expect((await app.request('/accounting/reports/pnl?from=2026-08-01&to=2026-08-31&department=hq')).status).toBe(400);
  });
});

/* By sub-department (SOP 1.1; chew 4 Nov 2026): one sub-department's P&L; a built-in one also counts its department's
   lines that name none (they read as it). */
describe('the P&L by sub-department', () => {
  const ROWS: Row[] = [
    gl('590-0000', 'INCOME', 0, 150_000, { department: 'rental' }),
    gl('310-0010', 'ASSET', 150_000, 0, { department: 'rental' }),
    gl('900-A001', 'EXPENSE', 5_000, 0, { department: 'rental', sub_department_id: 's-cln' }),
    gl('900-A001', 'EXPENSE', 3_000, 0, { department: 'rental' }),
    gl('310-0010', 'ASSET', 0, 8_000, { department: 'rental' }),
  ];
  const SUBS: Row[] = [
    { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
    { id: 's-cln', company_id: CO, department: 'rental', name: 'Cleaning', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
  ];
  type Pnl = { otherIncome: Line[]; expenses: Line[]; costOfSales: Line[] };
  const pnl = async (app: Hono, q: string) => (await app.request(`/accounting/reports/pnl?from=2026-08-01&to=2026-08-31&${q}`));

  test('Cleaning counts only its own lines; Rental (general) also those that name none', async () => {
    const { app, sb } = harness(ROWS);
    Object.assign(sb.tables, { acc_sub_departments: SUBS });
    const cln = await (await pnl(app, 'subDepartment=s-cln')).json() as Pnl;
    expect(cln.expenses.map((l) => [l.code, l.amountSen])).toEqual([['900-A001', 5_000]]);
    expect(cln.otherIncome).toEqual([]);
    expect(cln.costOfSales).toEqual([]);
    const gen = await (await pnl(app, 'subDepartment=s-gen')).json() as Pnl;
    expect(gen.expenses.map((l) => [l.code, l.amountSen])).toEqual([['900-A001', 3_000]]);
    expect(gen.otherIncome.map((l) => [l.code, l.amountSen])).toEqual([['590-0000', 150_000]]);
  });

  /* Final review: The Conts is built in but not its department's default — untagged Renovation reads as Dream Crafter. */
  test('In-house Reno (The Conts) counts only its own lines; Dream Crafter takes the untagged Renovation ones, and the stock', async () => {
    const { app, sb } = harness([
      gl('900-A001', 'EXPENSE', 7_000, 0, { department: 'supply', sub_department_id: 's-tc' }),
      gl('900-A001', 'EXPENSE', 2_000, 0, { department: 'supply' }),
      gl('310-0010', 'ASSET', 0, 9_000, { department: 'supply' }),
    ]);
    Object.assign(sb.tables, { acc_sub_departments: [
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-tc', company_id: CO, department: 'supply', name: 'In-house Reno (The Conts)', fixed_key: 'theconts', staff_department_id: null, active: true, sort: 20 },
    ] });
    type Team = Pnl & { stock: { closingProvisional: boolean }; totals: Record<string, number> };
    const [tc, dc, both] = await Promise.all(['subDepartment=s-tc', 'subDepartment=s-dc', 'department=supply'].map(async (q) => (await pnl(app, q)).json() as Promise<Team>));
    expect(tc!.expenses.map((l) => [l.code, l.amountSen])).toEqual([['900-A001', 7_000]]);
    expect(dc!.expenses.map((l) => [l.code, l.amountSen])).toEqual([['900-A001', 2_000]]);
    /* The closing stock once, so the two teams are the department (owner, 29 Dec 2026: Renovation by brand). */
    expect([tc!.costOfSales, tc!.stock.closingProvisional]).toEqual([[], false]);
    expect(dc!.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['620-0001', -10_000]]);
    for (const key of Object.keys(both!.totals)) expect([key, tc!.totals[key]! + dc!.totals[key]!]).toEqual([key, both!.totals[key]]);
  });

  /* The Overall page's By department table (finance, 21 Dec 2026: the departments' P&Ls did not add up to Overall). */
  test('the whole company comes back by department and sub-department too, and the parts add up to it', async () => {
    const { app } = harness([
      ...ROWS,
      gl('501-0000', 'INCOME', 0, 100_000, { department: 'supply', sub_department_id: 's-tc' }),
      gl('601-0003', 'EXPENSE', 60_000, 0, { department: 'supply', sub_department_id: 's-tc' }),
      gl('900-A001', 'EXPENSE', 12_000, 0, { department: 'shared' }),
      gl('950-0000', 'EXPENSE', 700, 0),
      gl('900-A001', 'EXPENSE', 99_999, 0, { department: 'shared', posted: false }),
    ]);
    type Totals = Record<string, number>;
    const body = async (q: string) => (await (await pnl(app, q)).json()) as { totals: Totals; departments: Array<{ department: string | null; subDepartmentId: string | null; totals: Totals }> };
    const all = await body('');
    const net = (department: string | null, sub: string | null = null) => all.departments.find((d) => d.department === department && d.subDepartmentId === sub)?.totals.netProfitSen;
    expect(net('rental')).toBe(150_000 - 3_000);
    expect(net('rental', 's-cln')).toBe(-5_000);
    expect(net('supply', 's-tc')).toBe(100_000 - 60_000);
    /* The closing stock of 10,000 is the supply chain's, on its lines that name no sub-department. */
    expect(net('supply')).toBe(10_000);
    expect(net('shared')).toBe(-12_000);
    expect(net(null)).toBe(-700);
    for (const key of Object.keys(all.totals)) expect([key, all.departments.reduce((n, d) => n + d.totals[key]!, 0)]).toEqual([key, all.totals[key]]);
    /* Rental alone names only its own parts, and holds no stock. */
    const rental = await body('department=rental');
    expect(rental.departments.map((d) => [d.department, d.subDepartmentId])).toEqual([['rental', null], ['rental', 's-cln']]);
    expect(rental.departments.reduce((n, d) => n + d.totals.netProfitSen!, 0)).toBe(rental.totals.netProfitSen);
  });

  test('an unknown sub-department is a 400', async () => {
    const { app, sb } = harness(ROWS);
    Object.assign(sb.tables, { acc_sub_departments: SUBS });
    expect((await pnl(app, 'subDepartment=nope')).status).toBe(400);
  });
});

/* The Conts' ledger opens on AutoCount's trial balance, which has the stock its last year opened with and no closing stock: one
   side of a pair. Set aside with the ledger's other stock lines, it left the balance sheet out by it on every date (28 Dec 2026). */
describe('the stock in the opening entry, with no closing stock against it', () => {
  const OPENED: Row[] = [
    gl('501-0000', 'INCOME', 0, 10_000, { entry_date: '2026-08-31' }), gl('600-0000', 'EXPENSE', 6_500, 0, { entry_date: '2026-08-31' }), gl('310-0010', 'ASSET', 3_500, 0, { entry_date: '2026-08-31' }),
    gl('501-0000', 'INCOME', 0, 2_000, { entry_date: '2026-09-15' }), gl('310-0010', 'ASSET', 2_000, 0, { entry_date: '2026-09-15' }),
  ];

  /* The Conts books every kind of opening stock on the one account. */
  const opened = () => {
    const { app, sb } = harness(OPENED, []);
    sb.tables.acc_account_roles = ['CUSTOMER', 'DISPLAY', 'SERVICE'].map((b) => ({ company_id: CO, role: `OPENING_STOCK_${b}`, account_code: '600-0000' }));
    return app;
  };

  test('is a cost of the year before: retained earnings bear it, and the sheet balances on every date', async () => {
    const app = opened();
    const asOf = async (day: string) => (await (await app.request(`/accounting/reports/balance-sheet?asOf=${day}`)).json() as { assets: Line[]; totals: Record<string, number> });
    expect((await asOf('2026-08-31')).totals).toMatchObject({ assetsSen: 3_500, earningsSen: 3_500, retainedEarningsSen: 0, currentYearEarningsSen: 3_500, checkSen: 0 });
    const sep = await asOf('2026-09-30');
    expect(sep.totals).toMatchObject({ assetsSen: 5_500, earningsSen: 5_500, retainedEarningsSen: 3_500, currentYearEarningsSen: 2_000, checkSen: 0 });
    expect(sep.assets.map((l) => l.code)).toEqual(['310-0010']);
  });

  test('the P&L has it in the month of the opening entry, and in no month after', async () => {
    const app = opened();
    type Pnl = { costOfSales: Line[]; totals: Record<string, number>; departments: Array<{ totals: Record<string, number> }> };
    const pnl = async (from: string, to: string) => (await (await app.request(`/accounting/reports/pnl?from=${from}&to=${to}`)).json() as Pnl);
    const aug = await pnl('2026-08-01', '2026-08-31');
    expect(aug.costOfSales.map((l) => [l.code, l.amountSen])).toEqual([['600-0000', 6_500]]);
    expect(aug.totals.netProfitSen).toBe(3_500);
    expect(aug.departments.reduce((t, d) => t + d.totals.netProfitSen!, 0)).toBe(3_500);
    const sep = await pnl('2026-09-01', '2026-09-30');
    expect(sep.costOfSales).toEqual([]);
    expect(sep.totals.netProfitSen).toBe(2_000);
  });
});

/* The fiscal year on the balance sheet (spec 3.7): earnings split at the start of the fiscal year the date falls
   in — retained earnings before it, profit this year from it — and the two add up to the earnings, so the
   self-check still reads zero. Conts ends its year in August (the default). */
describe('the balance sheet splits earnings at the fiscal year start', () => {
  test('August income is retained, September income is this year', async () => {
    const { app } = harness([
      gl('590-0000', 'INCOME', 0, 10_000, { entry_date: '2026-08-15' }), gl('310-0010', 'ASSET', 10_000, 0, { entry_date: '2026-08-15' }),
      gl('590-0000', 'INCOME', 0, 5_000, { entry_date: '2026-09-15' }), gl('310-0010', 'ASSET', 5_000, 0, { entry_date: '2026-09-15' }),
    ], []);
    const bs = await (await app.request('/accounting/reports/balance-sheet?asOf=2026-12-31')).json() as { totals: Record<string, number> };
    expect(bs.totals.retainedEarningsSen).toBe(10_000);
    expect(bs.totals.currentYearEarningsSen).toBe(5_000);
    expect(bs.totals.earningsSen).toBe(15_000);
    expect(bs.totals.checkSen).toBe(0);
  });

  test('the fiscal year end month comes from the ledger settings', async () => {
    const { app, sb } = harness([
      gl('590-0000', 'INCOME', 0, 10_000, { entry_date: '2026-08-15' }), gl('310-0010', 'ASSET', 10_000, 0, { entry_date: '2026-08-15' }),
    ], []);
    sb.tables.acc_company_settings = [{ company_id: CO, ledger_start_date: null, fiscal_year_end_month: 12 }];
    const bs = await (await app.request('/accounting/reports/balance-sheet?asOf=2026-12-31')).json() as { totals: Record<string, number> };
    expect(bs.totals.retainedEarningsSen).toBe(0);
    expect(bs.totals.currentYearEarningsSen).toBe(10_000);
  });
});
