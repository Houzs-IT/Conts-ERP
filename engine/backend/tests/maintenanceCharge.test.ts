/* Maintenance's income (chew, 9 and 22 Dec 2026). Pinned:
     · each finished job counts at its kind's department charge, by the job's name, the most charged first; the problems
       handed to the office on a visit are one Check item, as Technician pay counts them;
     · a contractor's repair charged to an owner counts in the month it comes off the owner's month, apart from the jobs;
     · a job with no kind, or whose kind has no department charge that day, is not counted, and is counted apart;
     · a charge outside the period does not count;
     · it is read with the statements' key, for a period of whole days, a year or so at most. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../src/scm/lib/fake-postgrest';
import { chargeOf, maintenanceCharge, type ChargeRow } from '../src/acc/maintenance-charge';

const CO = 1;
type Row = ChargeRow & { id: string; day: string };
const row = (id: string, day: string, over: Partial<Row> = {}): Row => ({ id, day, source: 'job', kind: 'Small item', charge_sen: 2000, ...over });

const ROWS: Row[] = [
  row('j1', '2026-11-03'),
  row('j2', '2026-11-30', { charge_sen: '2500' }),
  row('j3', '2026-11-10', { kind: 'Big item', charge_sen: 9000 }),
  row('j4', '2026-11-11', { source: 'check', kind: 'Check item', charge_sen: 1500 }),
  row('j5', '2026-11-12', { kind: null, charge_sen: null }),
  row('j6', '2026-11-13', { kind: 'Pass key', charge_sen: null }),
  row('j7', '2026-11-14', { kind: 'Pass key', charge_sen: null }),
  row('j8', '2026-10-31'),
  row('j9', '2026-12-01'),
  row('r1', '2026-11-01', { source: 'repair', kind: null, charge_sen: 45000 }),
  row('r2', '2026-11-01', { source: 'repair', kind: null, charge_sen: 5500 }),
  row('r3', '2026-12-01', { source: 'repair', kind: null, charge_sen: 700 }),
];

const world = () => publicTablesOnly(fakeSb({ conts_maintenance_charges: ROWS }), ['conts_maintenance_charges']);

describe("Maintenance's income: the jobs and the repairs", () => {
  test('each priced job by its name, the repairs apart; no kind and no charge counted apart', () => {
    expect(chargeOf(ROWS.filter((r) => r.day >= '2026-11-01' && r.day <= '2026-11-30'))).toEqual({
      chargeSen: 4500 + 9000 + 1500 + 50500,
      jobs: {
        jobs: 4, chargeSen: 15000,
        kinds: [
          { kind: 'Big item', jobs: 1, chargeSen: 9000 },
          { kind: 'Small item', jobs: 2, chargeSen: 4500 },
          { kind: 'Check item', jobs: 1, chargeSen: 1500 },
        ],
      },
      repairs: { repairs: 2, chargeSen: 50500 },
      noKind: 1,
      noPrice: 2,
    });
  });

  test('nothing in the period: nothing', () => {
    expect(chargeOf([])).toEqual({ chargeSen: 0, jobs: { jobs: 0, chargeSen: 0, kinds: [] }, repairs: { repairs: 0, chargeSen: 0 }, noKind: 0, noPrice: 0 });
  });

  test('a period of several months counts every charge in it, and none outside', async () => {
    expect(await maintenanceCharge(world(), '2026-10-01', '2026-11-30')).toMatchObject({ from: '2026-10-01', to: '2026-11-30', chargeSen: 67500, jobs: { jobs: 5 }, repairs: { repairs: 2 } });
    expect(await maintenanceCharge(world(), '2026-12-01', '2026-12-31')).toMatchObject({ chargeSen: 2700, jobs: { chargeSen: 2000 }, repairs: { chargeSen: 700 } });
  });
});

describe('who reads it', () => {
  test("the statements' key, and a period of whole days", async () => {
    const { Hono } = await import('hono');
    const { maintenanceChargeHandler } = await import('../src/acc/maintenance-charge');
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); c.set('houzsUser' as never, { name: 'x', permissions_set: new Set(perms) } as never); await next(); });
      a.get('/r', maintenanceChargeHandler as never);
      return a;
    };
    const books = ['scm.payment_voucher.post'];
    expect((await appWith([]).request('/r?from=2026-11-01&to=2026-11-30')).status).toBe(403);
    expect((await appWith(books).request('/r?from=2026-11&to=2026-11-30')).status).toBe(400);
    expect((await appWith(books).request('/r?from=2025-01-01&to=2026-11-30')).status).toBe(400);
    const ok = await appWith(books).request('/r?from=2026-11-01&to=2026-11-30');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ from: '2026-11-01', to: '2026-11-30', chargeSen: 65500, noKind: 1, noPrice: 2 });
  });
});
