/* Profit and loss · Rental by contract type, from the records (finance, 18 Dec 2026; chew, 22 Dec 2026). Pinned:
     · Property OS is asked with a signed statement for the person and the purpose; its refusal is passed on in its words,
       and an answer that is not whole is refused, never shown in part;
     · the units' contract types can be asked alone, twelve months at a time;
     · the engine adds what the columns' cleans cost inside the company, which additional deductions are Maintenance's
       repairs, the technicians' jobs, the payments owners paid back, and what the ledger has of those already;
     · it is read with the statements' key. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askRentalSplit, askUnitPlaces, rentalSplitHandler, SPLIT_AUDIENCE, type ColumnFigures, type MonthSplit } from '../src/conts/pnl-rental-split';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';

const SECRET = 'x'.repeat(40);
const ENV = { CONTS_SSO_SECRET: SECRET, PUBLIC_APP_URL: 'https://erp.example.com/' };
const none: ColumnFigures = { income: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, ownerBase: 0, topUp: 0, rentBack: 0, late: 0 };
const MONTH: MonthSplit = {
  columns: {
    ps: { ...none, income: 10_000_000, cleaning: 900_000, utilities: 500_000, additional: 45_000, misc: 20_000, ownerBase: 6_000_000, topUp: 30_000 },
    lt: { ...none, income: 3_000_000, cleaning: 300_000, additional: 5_000, ownerBase: 2_500_000, rentBack: 210_000 },
    lm: { ...none, income: 400_000, ownerBase: 380_000 },
    r2r: { ...none, income: 1_800_000, ownerBase: 1_700_000, late: -5_000 },
  },
  leftOut: { own: 2, none: 1 },
  additional: { e1: 30_000, e2: 15_000, e3: 5_000 },
  o2: [{ id: 'a-1', unitId: 'u-ps', amount: -16_000 }, { id: 'a-2', unitId: 'u-own', amount: -700 }, { id: 'a-3', unitId: 'u-lt', amount: 900 }],
  units: { 'u-ps': 'ps', 'u-lt': 'lt', 'u-lm': 'lm', 'u-r2r': 'r2r', 'u-own': 'own', 'u-none': 'none' },
};
const answer = (months: Record<string, unknown>) => new Response(JSON.stringify({ months }), { status: 200 });
const fromB64url = (v: string) => JSON.parse(atob(v.replace(/-/g, '+').replace(/_/g, '/')));

describe('asking Property OS', () => {
  test('a signed statement for this person and this purpose, and the month', async () => {
    let seen: { url: string; body: { statement: string; months: string[]; unitsOnly?: boolean } } | null = null;
    const got = await askRentalSplit(ENV, 'finance@example.com', '2026-11', async (url, init) => {
      seen = { url, body: JSON.parse(String(init.body)) };
      return answer({ '2026-11': MONTH });
    });
    expect(got).toEqual({ ok: true, split: MONTH });
    expect(seen!.url).toBe('https://erp.example.com/api/supply-chain/pnl-rental-split');
    expect(seen!.body.months).toEqual(['2026-11']);
    expect(seen!.body.unitsOnly).toBeUndefined();
    const claims = fromB64url(seen!.body.statement.split('.')[0]!);
    expect(claims.aud).toBe(SPLIT_AUDIENCE);
    expect(claims.email).toBe('finance@example.com');
    expect(claims.exp).toBeGreaterThan(Date.now());
  });

  test("Property OS's refusal is passed on in its own words", async () => {
    const said = 'The Unit report is not open to this account, so its figures are not shown here.';
    const got = await askRentalSplit(ENV, 'a@b.c', '2026-11', async () => new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: said } }), { status: 403 }));
    expect(got).toEqual({ ok: false, status: 403, reason: said });
  });

  test('unreachable, not set up, or an answer that is not whole', async () => {
    const ask = (reply: () => Promise<Response>) => askRentalSplit(ENV, 'a@b.c', '2026-11', reply);
    expect(await ask(async () => { throw new Error('down'); })).toMatchObject({ ok: false, status: 502, reason: 'The Unit report could not be reached.' });
    expect(await askRentalSplit({ PUBLIC_APP_URL: 'https://x' }, 'a@b.c', '2026-11')).toMatchObject({ ok: false, status: 501 });
    const { lm: _lm, ...three } = MONTH.columns;
    const { late: _late, ...noLate } = MONTH.columns.ps;
    const { units: _units, ...noUnits } = MONTH;
    for (const month of [undefined, { ...MONTH, columns: three }, { ...MONTH, columns: { ...MONTH.columns, ps: noLate } }, noUnits]) {
      expect(await ask(async () => answer({ '2026-11': month }))).toEqual({ ok: false, status: 502, reason: "The Unit report's answer could not be read." });
    }
    expect(await ask(async () => new Response('not json'))).toMatchObject({ ok: false, status: 502 });
  });

  test("the units' contract types alone, twelve months at a time", async () => {
    const months = Array.from({ length: 13 }, (_, i) => (i < 12 ? `2026-${String(i + 1).padStart(2, '0')}` : '2027-01'));
    const asked: Array<{ months: string[]; unitsOnly?: boolean }> = [];
    const reply = async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { months: string[]; unitsOnly?: boolean };
      asked.push(body);
      return answer(Object.fromEntries(body.months.map((m) => [m, { units: { 'u-1': m < '2026-07' ? 'ps' : 'lt' } }])));
    };
    const got = await askUnitPlaces(ENV, 'a@b.c', months, reply);
    expect(asked.map((x) => [x.months.length, x.unitsOnly])).toEqual([[12, true], [1, true]]);
    expect(got.ok && [got.places.get('2026-01'), got.places.get('2027-01')]).toEqual([{ 'u-1': 'ps' }, { 'u-1': 'lt' }]);
    expect(await askUnitPlaces(ENV, 'a@b.c', ['2026-11'], async () => answer({ '2026-11': {} }))).toMatchObject({ ok: false, status: 502 });
  });
});

describe('the month, with what only the engine has', () => {
  const clean = (id: string, unit_id: string | null, cleaner_pay: number | null, over: Row = {}): Row => ({ id, kind: 'turnover', unit_id, job_day: '2026-11-10', cleaner_pay, stay_channel: 'airbnb', ...over });
  const charge = (id: string, source: string, charge_sen: number | null, over: Row = {}): Row => ({ id, source, day: '2026-11-01', kind: source === 'repair' ? null : 'Small item', charge_sen, ...over });
  const TABLES: Record<string, Row[]> = {
    conts_cleaning_jobs: [
      clean('c1', 'u-ps', 7_000), clean('c2', 'u-lt', 9_000), clean('c3', 'u-r2r', null),
      // Not Rental's to pay for: own use, no contract, a unit the report does not know, an outside client's, an owner's own stay, another month.
      clean('c4', 'u-own', 8_000), clean('c5', 'u-none', 8_000), clean('c6', 'u-gone', 8_000), clean('c7', null, null),
      clean('c8', 'u-ps', 7_000, { stay_channel: 'owner_stay' }), clean('c9', 'u-ps', 7_000, { job_day: '2026-12-01' }),
    ],
    conts_maintenance_charges: [
      // e1 is on the report at 300.00; e9 is on a unit in no column.
      charge('e1', 'repair', 31_000), charge('e9', 'repair', 4_000), charge('j1', 'job', 2_500), charge('j2', 'check', 1_500), charge('j3', 'job', null), charge('e2', 'repair', 15_000, { day: '2026-12-01' }),
    ],
    acc_sub_departments: [], accounts: [{ company_id: 1, account_code: '601-0001', account_name: 'UPKEEP', account_type: 'EXPENSE', section: null }],
    ledger_owner_charges: [{ line_id: 'l-1', unit_id: 'u-ps', adjustment_id: 'a-1' }], payment_request_recoveries: [], staff_receipt_recoveries: [],
    v_gl_entries: [
      { line_id: 'l-1', company_id: 1, account_code: '601-0001', debit_sen: 16_000, credit_sen: 0, department: 'rental', sub_department_id: null },
      // The month's own entry for what owners are owed took 90.00 off already.
      { line_id: 'l-2', company_id: 1, source_type: 'OWO', entry_date: '2026-11-30', posted: true, reversed: false, reversed_by_je: null, account_code: '601-0001', account_name: 'UPKEEP', account_type: 'EXPENSE', debit_sen: 0, credit_sen: 9_000, department: 'rental', sub_department_id: null },
    ],
  };
  const app = (perms: string[], missing: Record<string, string[]> = {}, email: string | null = 'a@b.c') => {
    const sb = publicTablesOnly(fakeSb(TABLES, missing), ['conts_cleaning_jobs', 'conts_maintenance_charges']);
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('houzsUser' as never, { name: 'x', email, permissions_set: new Set(perms) } as never);
      c.set('supabase' as never, sb as never);
      c.set('companyId' as never, 1 as never);
      await next();
    });
    a.get('/r', rentalSplitHandler as never);
    return a;
  };
  const BOOKS = ['scm.payment_voucher.post'];
  afterEach(() => vi.unstubAllGlobals());

  test("the columns as they came, with the cleans' own cost, the repairs, the jobs and the payments owners paid back", async () => {
    vi.stubGlobal('fetch', async () => answer({ '2026-11': MONTH }));
    const res = await app(BOOKS).request('/r?month=2026-11', undefined, ENV);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      month: '2026-11', columns: MONTH.columns, leftOut: { own: 2, none: 1 },
      cleaning: { internalSen: 16_000, cleans: 2, noCost: 1 },
      repairsSen: 30_000, jobsSen: 4_000,
      paidBack: [{ code: '601-0001', name: 'UPKEEP', amountSen: 16_000 }], o2Left: { chargesSen: 700, creditsSen: 900 },
      booked: [{ code: '601-0001', name: 'UPKEEP', amountSen: 9_000 }],
    });
  });

  test('a read that fails is an error, never the month without it', async () => {
    vi.stubGlobal('fetch', async () => answer({ '2026-11': MONTH }));
    for (const missing of [{ conts_cleaning_jobs: ['cleaner_pay'] }, { conts_maintenance_charges: ['charge_sen'] }, { ledger_owner_charges: ['adjustment_id'] }]) {
      const res = await app(BOOKS, missing).request('/r?month=2026-11', undefined, ENV);
      expect(res.status).toBe(500);
      expect((await res.json() as { message: string }).message).toMatch(/could not be read/);
    }
  });

  test("the statements' key, a month, and an email to ask with; Property OS's refusal is the page's", async () => {
    expect((await app([]).request('/r?month=2026-11', undefined, ENV)).status).toBe(403);
    expect((await app(BOOKS).request('/r?month=2026-13', undefined, ENV)).status).toBe(400);
    expect(await (await app(BOOKS, {}, null).request('/r?month=2026-11', undefined, ENV)).json()).toMatchObject({ error: 'no_email' });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'Not open to you.' } }), { status: 403 }));
    const res = await app(BOOKS).request('/r?month=2026-11', undefined, ENV);
    expect([res.status, await res.json()]).toEqual([403, { error: 'unit_report', message: 'Not open to you.' }]);
  });
});
