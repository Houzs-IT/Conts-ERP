import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { SupabaseClient, User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));

const { trips } = await import('./trips');

const OFFICE = { id: 1, name: 'Office', position_name: 'Logistics Executive', permissions: ['scm.access'] };
const OWNER = { id: 2, name: 'Owner', position_name: 'Director', permissions: ['*'] };
const DRIVER = { id: 3, name: 'Ali', position_name: 'Driver', permissions: ['scm.access'] };
const OTHER_DRIVER = { id: 4, name: 'Bala', position_name: 'Driver', permissions: ['scm.access'] };
const OFFICE_WHO_DRIVES = { id: 5, name: 'Chong', position_name: 'Logistics Executive', permissions: ['scm.access'] };

let tables: Record<string, Array<Record<string, unknown>>>;

beforeEach(() => {
  const trip = (id: string, driver_id: string, status = 'IN_PROGRESS') => ({
    id, trip_no: id, status, company_id: 1, driver_id, helper_1_id: null, helper_2_id: null, lorry_id: null, trip_date: '2026-12-30',
  });
  tables = {
    trips: [trip('t-ali', 'd-ali'), trip('t-bala', 'd-bala'), trip('t-chong', 'd-chong')],
    drivers: [
      { id: 'd-ali', user_id: 3, name: 'Ali', vehicle: null, full_name: null },
      { id: 'd-bala', user_id: 4, name: 'Bala', vehicle: null, full_name: null },
      { id: 'd-chong', user_id: 5, name: 'Chong', vehicle: null, full_name: null },
    ],
    helpers: [],
    lorries: [],
    trip_locations: [],
  };
});

function app(user: object) {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.use('*', async (c, next) => {
    c.set('user', { id: 'u' } as unknown as User);
    c.set('companyId', 1 as Variables['companyId']);
    c.set('allowedCompanyIds', [1] as Variables['allowedCompanyIds']);
    c.set('supabase', fakeSb(tables) as unknown as SupabaseClient);
    c.set('houzsUser', user as Variables['houzsUser']);
    await next();
  });
  a.route('/trips', trips);
  return a;
}

const ping = (user: object, trip: string) => app(user).request(`/trips/${trip}/location`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: 3.1, lng: 101.6, accuracy: 10 }),
});
const listed = async (user: object, query: string) => {
  const res = await app(user).request(`/trips?status=IN_PROGRESS${query}`);
  return ((await res.json()) as { trips: Array<{ id: string }> }).trips.map((t) => t.id).sort();
};

describe('a trip position comes from its own crew only, never from an office phone with the driver page open', () => {
  it.each([['office', OFFICE], ['owner', OWNER], ['another driver', OTHER_DRIVER]])('%s is refused and nothing is saved', async (_n, user) => {
    expect((await ping(user, 't-ali')).status).toBe(403);
    expect(tables.trip_locations).toHaveLength(0);
  });

  it.each([['the driver', DRIVER, 't-ali'], ['an office person driving that trip', OFFICE_WHO_DRIVES, 't-chong']])('%s is saved', async (_n, user, trip) => {
    const res = await ping(user, trip);
    expect(await res.json()).toMatchObject({ ok: true, accepted: true });
    expect(tables.trip_locations).toHaveLength(1);
  });
});

describe('GET /trips?mine=1', () => {
  it('gives an office user none, and their board still has every trip', async () => {
    expect(await listed(OFFICE, '&mine=1')).toEqual([]);
    expect(await listed(OWNER, '&mine=1')).toEqual([]);
    expect(await listed(OFFICE, '')).toEqual(['t-ali', 't-bala', 't-chong']);
  });

  it('gives a driver their own trip', async () => {
    expect(await listed(DRIVER, '&mine=1')).toEqual(['t-ali']);
    expect(await listed(OFFICE_WHO_DRIVES, '&mine=1')).toEqual(['t-chong']);
  });
});

describe('GET /trips/active/locations', () => {
  const pingsOf = (trip: string, driver: string, n: number, newest: string) => Array.from({ length: n }, (_, i) => ({
    id: `${trip}-${i}`, trip_id: trip, driver_id: driver, lat: 3, lng: 101, accuracy_m: 5, company_id: 1,
    recorded_at: new Date(Date.parse(newest) - i * 25_000).toISOString(),
  }));

  it('shows every live trip and never reads the whole ping log', async () => {
    tables.trip_locations = [
      ...pingsOf('t-ali', 'd-ali', 3000, '2026-12-30T08:00:00Z'),
      ...pingsOf('t-bala', 'd-bala', 2, '2026-12-28T08:00:00Z'),
    ];
    const sb = fakeSb(tables) as unknown as { from: (t: string) => { select: (c: string) => unknown } };
    let read = 0;
    const counted = { from: (t: string) => {
      const q = sb.from(t);
      if (t !== 'trip_locations') return q;
      const wrap = (b: object): object => new Proxy(b, { get(o, k) {
        const v = Reflect.get(o, k) as unknown;
        if (typeof v !== 'function') return v;
        if (k === 'then') return (ok: (r: { data: unknown[] }) => unknown, no: unknown) =>
          (v as (...a: unknown[]) => unknown).call(o, (r: { data: unknown[] }) => { read += r.data.length; return ok(r); }, no);
        return (...a: unknown[]) => { const r = (v as (...x: unknown[]) => unknown).apply(o, a); return typeof r === 'object' && r ? wrap(r) : r; };
      } });
      return wrap(q);
    } };
    const a = new Hono<{ Bindings: Env; Variables: Variables }>();
    a.use('*', async (c, next) => {
      c.set('companyId', 1 as Variables['companyId']);
      c.set('allowedCompanyIds', [1] as Variables['allowedCompanyIds']);
      c.set('supabase', counted as unknown as SupabaseClient);
      c.set('houzsUser', OWNER as unknown as Variables['houzsUser']);
      await next();
    });
    a.route('/trips', trips);
    const res = await a.request('/trips/active/locations');
    const { locations } = (await res.json()) as { locations: Array<{ tripId: string; recordedAt: string }> };
    expect(locations.map((l) => [l.tripId, l.recordedAt])).toEqual([
      ['t-ali', '2026-12-30T08:00:00.000Z'], ['t-bala', '2026-12-28T08:00:00.000Z'],
    ]);
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(1000);
  });
});
