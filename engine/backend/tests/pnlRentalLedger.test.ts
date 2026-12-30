/* Profit and loss · Rental, from the ledger, by contract type (chew, 22 Dec 2026). Pinned:
     · a line for a unit is in the column of the contract the unit had in the line's month; the same account can be in
       several columns, and each column is a P&L of its own;
     · the Cleaning and Maintenance teams' lines are in none: Rental's page has neither;
     · lines with no unit, for the company's own use, or for a unit with no contract that month are in no column, and what
       they come to is told, so the columns and what is left add up to the page's Total;
     · drafts and reversal pairs are not in the books;
     · it is read with the statements' key, for a period of whole days. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { buildPnl, dbSources, type PnlReport } from '../src/scm/routes/accounting-reports';
import { placeLines, rentalLedger, rentalLedgerHandler } from '../src/conts/pnl-rental-ledger';
import type { UnitPlace } from '../src/conts/pnl-rental-split';

const CO = 1;
const CLEANING = 'sub-cleaning', MAINTENANCE = 'sub-maintenance', OTHER = 'sub-other';
const sub = (id: string, name: string, sort: number, over: Row = {}): Row => ({ id, company_id: CO, department: 'rental', name, fixed_key: null, staff_department_id: null, active: true, sort, reno_review: false, ...over });
const SUBS = [sub('sub-general', 'Rental (general)', 0, { fixed_key: 'rental_general' }), sub(CLEANING, 'Cleaning', 1), sub(MAINTENANCE, 'Maintenance', 2), sub(OTHER, 'Listing team', 3)];
const ACCOUNTS: Row[] = [
  { account_code: '551-0001', account_name: 'STAYS', account_type: 'INCOME', section: 'SALES' },
  { account_code: '651-0001', account_name: 'RENT TO OWNERS', account_type: 'EXPENSE', section: 'COST OF GOODS SOLD' },
  { account_code: '801-0001', account_name: 'PARKING', account_type: 'INCOME', section: 'OTHER INCOMES' },
  { account_code: '901-0001', account_name: 'SOFTWARE', account_type: 'EXPENSE', section: 'EXPENSES' },
].map((a) => ({ company_id: CO, ...a }));

let n = 0;
const line = (code: string, unit_id: string | null, credit: number, entry_date: string, over: Row = {}): Row => {
  const a = ACCOUNTS.find((x) => x.account_code === code)!;
  return {
    line_id: `l-${++n}`, company_id: CO, account_code: code, account_name: a.account_name, account_type: a.account_type,
    debit_sen: credit < 0 ? -credit : 0, credit_sen: credit > 0 ? credit : 0,
    entry_date, unit_id, department: 'rental', sub_department_id: null, posted: true, reversed: false, reversed_by_je: null, ...over,
  };
};
const LINES: Row[] = [
  // u-1 is on a profit share in October and a long let from November.
  line('551-0001', 'u-1', 100_000, '2026-10-20'), line('551-0001', 'u-1', 60_000, '2026-11-20'), line('651-0001', 'u-1', -50_000, '2026-11-25'),
  line('551-0001', 'u-ps', 200_000, '2026-11-05'), line('651-0001', 'u-ps', -140_000, '2026-11-25', { sub_department_id: OTHER }), line('801-0001', 'u-ps', 1_500, '2026-11-06'),
  line('551-0001', 'u-lm', 40_000, '2026-11-07'), line('651-0001', 'u-r2r', -165_000, '2026-11-08'),
  // In Total alone.
  line('901-0001', null, -8_000, '2026-11-09'), line('801-0001', null, 900, '2026-11-09'),
  line('651-0001', 'u-own', -90_000, '2026-11-10'), line('551-0001', 'u-none', 3_000, '2026-11-11'), line('901-0001', 'u-gone', -400, '2026-11-12'),
  // Not Rental's page: the two teams, another department, another company, outside the period, not in the books.
  line('901-0001', 'u-ps', -7_000, '2026-11-13', { sub_department_id: CLEANING }), line('901-0001', null, -7_000, '2026-11-13', { sub_department_id: MAINTENANCE }),
  line('901-0001', 'u-ps', -7_000, '2026-11-13', { department: 'supply' }), line('901-0001', 'u-ps', -7_000, '2026-11-13', { company_id: 2 }),
  line('901-0001', 'u-ps', -7_000, '2026-09-30'), line('901-0001', 'u-ps', -7_000, '2026-12-01'),
  line('901-0001', 'u-ps', -7_000, '2026-11-13', { posted: false }), line('901-0001', 'u-ps', -7_000, '2026-11-13', { reversed: true }), line('901-0001', 'u-ps', 7_000, '2026-11-14', { reversed_by_je: 'x' }),
];
const units = { 'u-ps': 'ps', 'u-lm': 'lm', 'u-r2r': 'r2r', 'u-own': 'own', 'u-none': 'none' } as const;
const PLACES = new Map<string, Record<string, UnitPlace>>([['2026-10', { ...units, 'u-1': 'ps' }], ['2026-11', { ...units, 'u-1': 'lt' }]]);
const world = (missing: Record<string, string[]> = {}) => fakeSb({
  v_gl_entries: LINES, accounts: ACCOUNTS, acc_sub_departments: SUBS, acc_report_layouts: [], acc_account_roles: [], journal_entries: [],
}, missing);

const amounts = (p: PnlReport) => Object.fromEntries((['tradingIncome', 'costOfSales', 'otherIncome', 'expenses'] as const).flatMap((b) => p[b].map((l) => [l.code, l.amountSen])));

describe("Rental's lines by contract type", () => {
  test('each line by its unit in its own month', () => {
    const at = placeLines([
      { unit_id: 'u-1', entry_date: '2026-10-31' }, { unit_id: 'u-1', entry_date: '2026-11-01' }, { unit_id: 'u-1', entry_date: '2026-12-01' },
      { unit_id: null, entry_date: '2026-11-01' }, { unit_id: '', entry_date: '2026-11-01' }, { unit_id: 'u-own', entry_date: '2026-11-01' },
    ], PLACES);
    expect(Object.fromEntries(Object.entries(at).map(([k, v]) => [k, v.length]))).toEqual({ ps: 1, lt: 1, lm: 0, r2r: 0, own: 1, none: 1, noUnit: 2 });
  });

  test('a column for each type; the columns and what is left are the whole of Rental', async () => {
    const r = await rentalLedger(world(), CO, [], PLACES, '2026-10-01', '2026-11-30');
    expect(amounts(r.columns.ps)).toEqual({ '551-0001': 300_000, '651-0001': 140_000, '801-0001': 1_500 });
    expect(amounts(r.columns.lt)).toEqual({ '551-0001': 60_000, '651-0001': 50_000 });
    expect(amounts(r.columns.lm)).toEqual({ '551-0001': 40_000 });
    expect(amounts(r.columns.r2r)).toEqual({ '651-0001': 165_000 });
    expect(r.columns.ps.totals).toMatchObject({ tradingIncomeSen: 300_000, grossProfitSen: 160_000, netProfitSen: 161_500 });
    expect(r.left).toEqual({ noUnit: { incomeSen: 900, costSen: 8_000 }, own: { incomeSen: 0, costSen: 90_000 }, none: { incomeSen: 3_000, costSen: 400 } });

    const whole = await buildPnl(dbSources(world(), CO, [], 'rental'), CO, '2026-10-01', '2026-11-30');
    const teams = -(7_000 + 7_000);
    const columns = Object.values(r.columns).reduce((sum, p) => sum + p.totals.netProfitSen, 0);
    const left = Object.values(r.left).reduce((sum, x) => sum + x.incomeSen - x.costSen, 0);
    expect(whole.ok && whole.report.totals.netProfitSen - teams).toBe(columns + left);
  });
});

describe('who reads it', () => {
  const app = (perms: string[], missing: Record<string, string[]> = {}) => {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('houzsUser' as never, { name: 'x', email: 'a@b.c', permissions_set: new Set(perms) } as never);
      c.set('supabase' as never, world(missing) as never);
      c.set('companyId' as never, CO as never);
      c.set('allowedCompanyIds' as never, [CO] as never);
      await next();
    });
    a.get('/r', rentalLedgerHandler as never);
    return (path: string) => a.request(path, undefined, { CONTS_SSO_SECRET: 'x'.repeat(40), PUBLIC_APP_URL: 'https://erp.example.com' });
  };
  const BOOKS = ['scm.payment_voucher.post'];
  afterEach(() => vi.unstubAllGlobals());

  test("the statements' key and a period; Property OS is asked for every month in it", async () => {
    let asked: { months: string[]; unitsOnly?: boolean } | null = null;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      asked = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ months: Object.fromEntries([...PLACES].map(([m, u]) => [m, { units: u }])) }));
    });
    expect((await app([])('/r?from=2026-10-01&to=2026-11-30')).status).toBe(403);
    expect((await app(BOOKS)('/r?from=2026-11&to=2026-11-30')).status).toBe(400);
    const res = await app(BOOKS)('/r?from=2026-10-01&to=2026-11-30');
    expect(res.status).toBe(200);
    expect(asked).toMatchObject({ months: ['2026-10', '2026-11'], unitsOnly: true });
    expect((await res.json() as { columns: { lt: PnlReport } }).columns.lt.totals.netProfitSen).toBe(10_000);
  });

  test('refused by Property OS, or a ledger that cannot be read: said in words', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'Not open to you.' } }), { status: 403 }));
    const refused = await app(BOOKS)('/r?from=2026-11-01&to=2026-11-30');
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'unit_report', message: 'Not open to you.' }]);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ months: { '2026-11': { units } } })));
    const down = await app(BOOKS, { v_gl_entries: ['unit_id'] })('/r?from=2026-11-01&to=2026-11-30');
    expect(down.status).toBe(500);
    expect((await down.json() as { message: string }).message).toMatch(/could not be read: ledger/);
  });
});
