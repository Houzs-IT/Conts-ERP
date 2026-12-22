// Profit and loss · Rental by contract type: the engine asks Property OS for the Unit report's totals (finance, 18 Dec 2026).
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askRentalSplit, rentalSplitHandler, RENT_ACCOUNT, SPLIT_AUDIENCE } from '../src/conts/pnl-rental-split';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';

const SECRET = 'x'.repeat(40);
const ENV = { CONTS_SSO_SECRET: SECRET, PUBLIC_APP_URL: 'https://erp.theconts.com/' };
const SPLIT = { ps: { income: 10_000_000, units: 40 }, lt: { income: 8_000_000, cost: 7_880_000, units: 30 }, r2r: { income: 0, cost: 1_500_000, units: 3 }, cleaning: 500_000 };
/** The LT and R2R units, as Property OS names them beside the totals. */
const UNITS = [{ unitId: 'lt-1', type: 'lt', counted: false }, { unitId: 'r2r-1', type: 'r2r', counted: true }, { unitId: 'r2r-2', type: 'r2r', counted: false }];

const fromB64url = (v: string) => JSON.parse(atob(v.replace(/-/g, '+').replace(/_/g, '/')));

describe('asking Property OS', () => {
  test('a signed statement for this person and this purpose, and the month', async () => {
    let seen: { url: string; body: { statement: string; months: string[] } } | null = null;
    const got = await askRentalSplit(ENV, 'finance@example.com', '2026-11', async (url, init) => {
      seen = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ months: { '2026-11': { ...SPLIT, rentUnits: UNITS } } }), { status: 200 });
    });
    expect(got).toEqual({ ok: true, split: SPLIT, rentUnits: UNITS });
    expect(seen!.url).toBe('https://erp.theconts.com/api/supply-chain/pnl-rental-split');
    expect(seen!.body.months).toEqual(['2026-11']);
    const claims = fromB64url(seen!.body.statement.split('.')[0]!);
    expect(claims.aud).toBe(SPLIT_AUDIENCE);
    expect(claims.email).toBe('finance@example.com');
    expect(claims.exp).toBeGreaterThan(Date.now());
  });

  test("Property OS's refusal is passed on in its own words", async () => {
    const got = await askRentalSplit(ENV, 'a@b.c', '2026-11', async () =>
      new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'The Unit report is not open to this account, so its figures are not shown here.' } }), { status: 403 }));
    expect(got).toEqual({ ok: false, status: 403, reason: 'The Unit report is not open to this account, so its figures are not shown here.' });
  });

  test('unreachable, unreadable or not set up', async () => {
    expect(await askRentalSplit(ENV, 'a@b.c', '2026-11', async () => { throw new Error('down'); })).toMatchObject({ ok: false, status: 502 });
    expect(await askRentalSplit(ENV, 'a@b.c', '2026-11', async () => new Response('{"months":{}}'))).toMatchObject({ ok: false, status: 502 });
    // Without the units, whose rent is whose cannot be told: no split, rather than one that counts a rent twice.
    expect(await askRentalSplit(ENV, 'a@b.c', '2026-11', async () => new Response(JSON.stringify({ months: { '2026-11': SPLIT } })))).toMatchObject({ ok: false, status: 502 });
    expect(await askRentalSplit({ PUBLIC_APP_URL: 'https://x' }, 'a@b.c', '2026-11')).toMatchObject({ ok: false, status: 501 });
  });
});

describe('who reads it', () => {
  test("the statements' key and a month", async () => {
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('houzsUser' as never, { name: 'x', email: 'a@b.c', permissions_set: new Set(perms) } as never); await next(); });
      a.get('/r', rentalSplitHandler as never);
      return a;
    };
    expect((await appWith([]).request('/r?month=2026-11')).status).toBe(403);
    expect((await appWith(['scm.payment_voucher.post']).request('/r?month=2026-13')).status).toBe(400);
  });
});

/* Finance books every tenant's rent on 550-0060, which LM reads (finance, 21 Dec 2026: an R2R unit's counted twice). */
describe("the LT and R2R units' rent on 550-0060", () => {
  const rent = (unit: string | null, credit: number, over: Row = {}): Row => ({
    company_id: 1, account_code: RENT_ACCOUNT, department: 'rental', unit_id: unit, debit_sen: 0, credit_sen: credit,
    entry_date: '2026-11-10', posted: true, reversed: false, reversed_by_je: null, ...over,
  });
  const LINES: Row[] = [
    rent('lt-1', 100_000), rent('lt-1', 0, { debit_sen: 10_000, entry_date: '2026-11-30' }),
    rent('r2r-1', 380_000), rent('r2r-2', 45_000),
    rent('managed-1', 30_000), rent(null, 7_000),
    // Not the month's rent in the books: another month, another account or department, a draft, a reversal pair.
    rent('lt-1', 900_000, { entry_date: '2026-10-31' }), rent('lt-1', 900_000, { entry_date: '2026-12-01' }),
    rent('lt-1', 900_000, { account_code: '550-0010' }), rent('lt-1', 900_000, { department: 'supply' }), rent('lt-1', 900_000, { company_id: 2 }),
    rent('lt-1', 900_000, { posted: false }), rent('lt-1', 900_000, { reversed: true, reversed_by_je: 'x' }), rent('lt-1', 0, { debit_sen: 900_000, reversed_by_je: 'y' }),
  ];
  const ask = (sb: unknown) => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ months: { '2026-11': { ...SPLIT, rentUnits: UNITS } } })));
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('houzsUser' as never, { name: 'x', email: 'a@b.c', permissions_set: new Set(['scm.payment_voucher.post']) } as never);
      c.set('supabase' as never, sb as never);
      c.set('companyId' as never, 1 as never);
      await next();
    });
    a.get('/r', rentalSplitHandler as never);
    return a.request('/r?month=2026-11', undefined, ENV);
  };
  afterEach(() => vi.unstubAllGlobals());

  test("each unit's rent once: in its own column, or left out when its contract's rent is in the split already", async () => {
    const res = await ask(fakeSb({ v_gl_entries: LINES }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ month: '2026-11', ...SPLIT, rent: { lt: 90_000, r2r: 45_000, counted: 380_000 } });
  });

  test('a ledger that cannot be read is an error, never the split without it', async () => {
    const res = await ask(fakeSb({ v_gl_entries: LINES }, { v_gl_entries: ['unit_id'] }));
    expect(res.status).toBe(500);
    expect((await res.json() as { message: string }).message).toMatch(/rent in the ledger/);
  });
});
