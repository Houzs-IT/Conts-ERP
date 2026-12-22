/* Cleaning's income from Rental (chew, 22 Dec 2026). Pinned:
     · each finished clean on a unit whose own day is in the period counts at its internal cost, by the type of clean
       (Basic, Deep, Light, in that order), long-term units' cleans as any other;
     · an outside client's clean (no unit) and a clean after an owner's own stay are not counted; a unit's clean with no
       internal cost is not counted either, and is counted apart;
     · a clean outside the period does not count;
     · it is read with the statements' key, for a period of whole days, a year or so at most. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../src/scm/lib/fake-postgrest';
import { chargeOf, cleaningCharge, type ChargeJob } from '../src/acc/cleaning-charge';

const CO = 1;
type Job = ChargeJob & { id: string; job_day: string };
const job = (id: string, job_day: string, over: Partial<Job> = {}): Job =>
  ({ id, kind: 'turnover', unit_id: 'u-1', job_day, cleaner_pay: 7000, stay_channel: 'airbnb', ...over });

const JOBS: Job[] = [
  job('c1', '2026-11-03'),
  job('c2', '2026-11-04', { unit_id: 'u-lt', stay_channel: null }),
  job('c3', '2026-11-05', { kind: 'deep_clean', cleaner_pay: 14300 }),
  job('c4', '2026-11-06', { kind: 'light_clean', cleaner_pay: 4500, stay_channel: 'booking_com' }),
  job('c5', '2026-11-07', { unit_id: null, cleaner_pay: null, stay_channel: null }),
  job('c6', '2026-11-08', { stay_channel: 'owner_stay', cleaner_pay: 8500 }),
  job('c7', '2026-11-09', { cleaner_pay: null }),
  job('c8', '2026-10-31'),
  job('c9', '2026-12-01'),
  job('c10', '2026-11-30', { cleaner_pay: '7500' }),
];

const world = () => publicTablesOnly(fakeSb({ conts_cleaning_jobs: JOBS }), ['conts_cleaning_jobs']);

describe("Cleaning's income from Rental: the cleans", () => {
  test('each unit clean at its internal cost, by type; outside clients, owners\' own stays and no cost left out', () => {
    expect(chargeOf(JOBS.filter((j) => j.job_day >= '2026-11-01' && j.job_day <= '2026-11-30'))).toEqual({
      chargeSen: 7000 + 7000 + 7500 + 14300 + 4500,
      cleans: 5,
      kinds: [
        { kind: 'turnover', label: 'Basic clean', cleans: 3, chargeSen: 21500 },
        { kind: 'deep_clean', label: 'Deep clean', cleans: 1, chargeSen: 14300 },
        { kind: 'light_clean', label: 'Light clean', cleans: 1, chargeSen: 4500 },
      ],
      noCost: 1,
      ownerStay: 1,
    });
  });

  test('no cleans: nothing', () => {
    expect(chargeOf([])).toEqual({ chargeSen: 0, cleans: 0, kinds: [], noCost: 0, ownerStay: 0 });
  });

  test('a period of several months counts every clean in it, and none outside', async () => {
    const r = await cleaningCharge(world(), '2026-10-01', '2026-11-30');
    expect(r).toMatchObject({ from: '2026-10-01', to: '2026-11-30', cleans: 6, chargeSen: 47300, noCost: 1, ownerStay: 1 });
    expect((await cleaningCharge(world(), '2026-12-01', '2026-12-31')).chargeSen).toBe(7000);
  });
});

describe('who reads it', () => {
  test("the statements' key, and a period of whole days", async () => {
    const { Hono } = await import('hono');
    const { cleaningChargeHandler } = await import('../src/acc/cleaning-charge');
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); c.set('houzsUser' as never, { name: 'x', permissions_set: new Set(perms) } as never); await next(); });
      a.get('/r', cleaningChargeHandler as never);
      return a;
    };
    const books = ['scm.payment_voucher.post'];
    expect((await appWith([]).request('/r?from=2026-11-01&to=2026-11-30')).status).toBe(403);
    expect((await appWith(books).request('/r?from=2026-11&to=2026-11-30')).status).toBe(400);
    expect((await appWith(books).request('/r?from=2026-11-30&to=2026-11-01')).status).toBe(400);
    expect((await appWith(books).request('/r?from=2025-01-01&to=2026-11-30')).status).toBe(400);
    const ok = await appWith(books).request('/r?from=2026-11-01&to=2026-11-30');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ from: '2026-11-01', to: '2026-11-30', chargeSen: 40300, cleans: 5, noCost: 1, ownerStay: 1 });
  });
});
