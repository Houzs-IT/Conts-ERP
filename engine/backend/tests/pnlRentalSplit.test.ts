// Profit and loss · Rental by contract type: the engine asks Property OS for the Unit report's totals (finance, 18 Dec 2026).
import { describe, expect, test } from 'vitest';
import { askRentalSplit, rentalSplitHandler, SPLIT_AUDIENCE } from '../src/conts/pnl-rental-split';

const SECRET = 'x'.repeat(40);
const ENV = { CONTS_SSO_SECRET: SECRET, PUBLIC_APP_URL: 'https://erp.theconts.com/' };
const SPLIT = { ps: { income: 11372055, units: 40 }, lt: { income: 9926526, cost: 9812639, units: 30 }, r2r: { income: 0, cost: 1614275, units: 3 } };

const fromB64url = (v: string) => JSON.parse(atob(v.replace(/-/g, '+').replace(/_/g, '/')));

describe('asking Property OS', () => {
  test('a signed statement for this person and this purpose, and the month', async () => {
    let seen: { url: string; body: { statement: string; months: string[] } } | null = null;
    const got = await askRentalSplit(ENV, 'finance@example.com', '2026-11', async (url, init) => {
      seen = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ months: { '2026-11': SPLIT } }), { status: 200 });
    });
    expect(got).toEqual({ ok: true, split: SPLIT });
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
    expect(await askRentalSplit({ PUBLIC_APP_URL: 'https://x' }, 'a@b.c', '2026-11')).toMatchObject({ ok: false, status: 501 });
  });
});

describe('who reads it', () => {
  test("the statements' key and a month", async () => {
    const { Hono } = await import('hono');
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
