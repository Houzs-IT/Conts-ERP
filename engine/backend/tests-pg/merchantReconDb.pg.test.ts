import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { pgTransactionSupabase } from '../src/scm/lib/pg-supabase-transaction';
import { settlementMaintenance, settlementSetup, settlementWatchlist } from '../src/scm/routes/accounting-settlement';

/* Migration 0580: what Merchant Recon reads on opening exists in the database. The real handlers on the real schema (every
   file in migrations-pg, a throwaway database on a local cluster), never staging or production. SKIPPED without
   TEST_DATABASE_URL. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
let sql: Sql;
const code = `T${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

const open = (path: string) => sql.begin(async (tx) => {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, pgTransactionSupabase(tx as unknown as Sql) as never);
    c.set('companyId' as never, 1 as never);
    c.set('houzsUser' as never, { name: 'Tester', permissions_set: ['scm.payment_voucher.post'] } as never);
    c.set('allowedCompanyIds' as never, [1] as never);
    c.set('companies' as never, [{ id: 1, code: 'HOUZS', name: 'The Conts' }] as never);
    await next();
  });
  app.get('/setup', settlementSetup);
  app.get('/watchlist', settlementWatchlist);
  app.get('/maintenance', settlementMaintenance);
  const res = await app.request(path);
  return { status: res.status, body: await res.json() };
});

describePg('Merchant Recon on the real database', () => {
  beforeAll(() => { sql = postgres(url, { max: 1, onnotice: () => {} }); });
  afterAll(async () => {
    await sql`delete from scm.acc_company_acquirers where acquirer_code = ${code}`;
    await sql`delete from scm.acc_acquirer_config where code = ${code}`;
    await sql.end();
  });

  test('opens while no merchant is set up', async () => {
    expect(await open('/setup')).toMatchObject({ status: 200 });
    expect(await open('/watchlist')).toMatchObject({ status: 200 });
    expect(await open('/maintenance')).toMatchObject({ status: 200 });
  });

  test('opens with a merchant, and lists it with its other names', async () => {
    await sql`insert into scm.acc_acquirer_config (code, display_name, so_names) values (${code}, ${code}, ${['Pinelabs']})`;
    await sql`insert into scm.acc_company_acquirers (company_id, acquirer_code) values (1, ${code})`;
    expect(await open('/setup')).toMatchObject({ status: 200, body: { acquirers: expect.arrayContaining([expect.objectContaining({ code, so_names: ['Pinelabs'] })]) } });
    expect(await open('/watchlist')).toMatchObject({ status: 200 });
  });
});
