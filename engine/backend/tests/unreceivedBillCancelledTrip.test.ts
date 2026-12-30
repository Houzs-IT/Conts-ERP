// A draft supplier invoice could be confirmed after its goods receipt was cancelled, and a cancelled delivery could still be
// put on a lorry's trip and counted in the lorry's figures (Houzs #6191).
import { Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { unreceivedGrnRefusal } from '../src/scm/lib/pi-grn-received-guard';

const D1 = '11111111-1111-4111-8111-111111111111';
const D2 = '22222222-2222-4222-8222-222222222222';
const D9 = '99999999-9999-4999-8999-999999999999';

let tables: Record<string, Row[]> = {};
vi.mock('../src/scm/middleware/auth', () => ({
  supabaseAuth: async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('supabase', fakeSb(tables));
    c.set('user', { id: 'u1' });
    c.set('companyId', 1);
    c.set('allowedCompanyIds', [1]);
    await next();
  },
}));
import { lorryCapacity } from '../src/scm/routes/lorry-capacity';
import { trips } from '../src/scm/routes/trips';

const app = new Hono();
app.route('/trips', trips);
app.route('/lorry-capacity', lorryCapacity);

beforeEach(() => {
  tables = {
    grns: [
      { id: 'g1', company_id: 1, grn_number: 'GR-1', status: 'POSTED' },
      { id: 'g2', company_id: 1, grn_number: 'GR-2', status: 'CANCELLED' },
      { id: 'g3', company_id: 1, grn_number: 'GR-3', status: 'CLOSED' },
    ],
    grn_items: ['g1', 'g2', 'g3'].map((g) => ({ id: `${g}-a`, company_id: 1, grn_id: g })),
    trips: [{ id: 't1', company_id: 1, lorry_id: 'l1', trip_date: '2026-12-10', status: 'PLANNED' }],
    trip_stops: [],
    delivery_orders: [
      { id: D1, company_id: 1, status: 'LOADED', local_total_sen: 50000, debtor_name: 'A' },
      { id: D2, company_id: 1, status: 'CANCELLED', local_total_sen: 70000, debtor_name: 'B' },
      { id: D9, company_id: 2, status: 'LOADED', local_total_sen: 90000, debtor_name: 'C' },
    ],
    lorries: [{ id: 'l1', company_id: 1, plate: 'ABC 1', type: 'VAN', is_internal: true, active: true }],
    lorry_maintenance: [],
  };
});

test('goods that were received may be billed, a finished receipt included', async () => {
  expect(await unreceivedGrnRefusal(fakeSb(tables), 1, ['g1-a', 'g3-a', null])).toBeNull();
  expect(await unreceivedGrnRefusal(fakeSb(tables), 1, [null])).toBeNull();
});

test('a cancelled receipt refuses the invoice and is named', async () => {
  const out = await unreceivedGrnRefusal(fakeSb(tables), 1, ['g1-a', 'g2-a']);
  expect(out).toMatchObject({ status: 409, body: { error: 'grn_not_posted', grnNumbers: ['GR-2'] } });
});

test('receipts that cannot be read refuse too', async () => {
  const out = await unreceivedGrnRefusal(fakeSb(tables, { grns: ['status'] }), 1, ['g1-a']);
  expect(out).toMatchObject({ status: 503, body: { error: 'lookup_failed' } });
});

const addStop = (doId: string) => app.request('/trips/t1/stops', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doId, stopType: 'DELIVERY' }),
});

test('only a live delivery of this company goes on a trip', async () => {
  expect((await addStop(D2)).status).toBe(409);
  expect((await addStop(D9)).status).toBe(404);
  expect(tables.trip_stops).toHaveLength(0);
  expect((await addStop(D1)).status).toBe(201);
  expect(tables.trip_stops).toMatchObject([{ do_id: D1, revenue_sen: 50000 }]);
});

test('a cancelled delivery adds nothing to its lorry', async () => {
  tables.trip_stops = [
    { id: 's1', trip_id: 't1', do_id: D1, stop_type: 'DELIVERY', revenue_sen: 50000 },
    { id: 's2', trip_id: 't1', do_id: D2, stop_type: 'DELIVERY', revenue_sen: 70000 },
  ];
  const res = await app.request('/lorry-capacity?from=2026-12-01&to=2026-12-31');
  const body: { lorries: Row[] } = await res.json();
  expect(body.lorries).toMatchObject([{ deliveries: 1, delivery_revenue_sen: 50000 }]);
});
