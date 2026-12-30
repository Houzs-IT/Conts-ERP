// CONTS-0138 (Hub, 22 Dec 2026): the buyer does not always know the delivery
// date, so Expected Delivery can be ASAP instead of a date. A dated PO must
// keep saving exactly as before.
//
// Drives the REAL create and PATCH handlers through the fake PostgREST client
// (same seam as mfgPoBlankExpectedAt.test.ts) and asserts on the row that reached
// the database. Against the pre-change handlers the ASAP tests fail: there is
// no expected_asap column to write, and a blank date stamps today.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import { todayMyt } from '../lib/my-time';
import type { Env, Variables } from '../env';

const sb = fakeSb({
  purchase_orders: [],
  purchase_order_items: [],
  grns: [],
  app_config: [],
  entity_audit_log: [],
});

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const lastPo = () => (sb.tables.purchase_orders[sb.tables.purchase_orders.length - 1] ?? {}) as Row;

const CALLER = {
  id: '7', email: 'buyer@houzs.test', app_metadata: {},
  user_metadata: { name: 'Buyer' }, aud: 'authenticated', created_at: '',
} as unknown as User;

const { mfgPurchaseOrders, recomputePoExpectedAt } = await import('./mfg-purchase-orders');

function app() {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', 1);
    await next();
  });
  a.route('/', mfgPurchaseOrders);
  return a;
}

async function post(body: Record<string, unknown>) {
  return app().request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function patch(id: string, body: Record<string, unknown>) {
  return app().request(`/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  sb.tables.purchase_orders.length = 0;
  sb.tables.purchase_orders.push({
    id: 'po-1', company_id: 1, po_number: 'PO-0001', status: 'SUBMITTED',
    po_date: '2026-12-01', expected_at: '2026-12-10', expected_asap: false,
  });
});

describe('POST mfg purchase order — ASAP expected delivery', () => {
  it('saves a PO marked ASAP with no date, and does not stamp today', async () => {
    const res = await post({ supplierId: 'sup-1', purchaseLocationId: 'loc-1', expectedAsap: true });
    expect(res.status).toBe(201);
    expect(lastPo().expected_asap).toBe(true);
    expect(lastPo().expected_at).toBeNull();
  });

  it('a dated PO keeps its date and is not ASAP', async () => {
    const res = await post({ supplierId: 'sup-1', purchaseLocationId: 'loc-1', expectedAt: '2027-01-15' });
    expect(res.status).toBe(201);
    expect(lastPo().expected_asap).toBe(false);
    expect(lastPo().expected_at).toBe('2027-01-15');
  });

  it('a blank PO that is not ASAP still defaults to today, as before', async () => {
    const res = await post({ supplierId: 'sup-1', purchaseLocationId: 'loc-1' });
    expect(res.status).toBe(201);
    expect(lastPo().expected_asap).toBe(false);
    expect(lastPo().expected_at).toBe(todayMyt());
  });
});

describe('PATCH mfg purchase order — ASAP expected delivery', () => {
  it('switching a dated PO to ASAP clears its date and sets the flag', async () => {
    const res = await patch('po-1', { expectedAsap: true, expectedAt: '' });
    expect(res.status).toBe(200);
    const row = sb.tables.purchase_orders[0] as Row;
    expect(row.expected_asap).toBe(true);
    expect(row.expected_at).toBeNull();
  });

  it('typing a date on an ASAP PO clears the ASAP flag', async () => {
    sb.tables.purchase_orders[0]!.expected_asap = true;
    sb.tables.purchase_orders[0]!.expected_at = null;
    const res = await patch('po-1', { expectedAt: '2027-02-01' });
    expect(res.status).toBe(200);
    const row = sb.tables.purchase_orders[0] as Row;
    expect(row.expected_asap).toBe(false);
    expect(row.expected_at).toBe('2027-02-01');
  });
});

describe('the expected date of a PO after a line is saved', () => {
  const headerAfter = async (header: Partial<Row>, lineDeliveryDates: Array<string | null>): Promise<Row> => {
    Object.assign(sb.tables.purchase_orders[0]!, header);
    sb.tables.purchase_order_items = lineDeliveryDates.map((deliveryDate, index) => ({ id: `line-${index}`, purchase_order_id: 'po-1', delivery_date: deliveryDate }));
    await recomputePoExpectedAt(sb, 'po-1');
    return sb.tables.purchase_orders[0]!;
  };

  it('stays as it is when no line has a delivery date', async () => {
    expect((await headerAfter({}, [null, null])).expected_at).toBe('2026-12-10');
  });

  it('is the earliest delivery date of the lines', async () => {
    expect((await headerAfter({}, [null, '2027-01-20', '2027-01-10'])).expected_at).toBe('2027-01-10');
  });

  it('stays empty on an ASAP PO even when a line has a delivery date', async () => {
    expect(await headerAfter({ expected_at: null, expected_asap: true }, ['2027-01-10'])).toMatchObject({ expected_at: null, expected_asap: true });
  });
});
