import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));

import { mfgPurchaseOrders } from './mfg-purchase-orders';

const PLAN_AT = '2026-12-30T08:00:00.000Z';
const poLine = (status: string, createdAt: string): Row => ({
  id: 'p1', company_id: 1, so_item_id: 'line-1', created_at: createdAt, po: { status },
});

describe('ordering from an MRP plan that is older than a PO on the same lines', () => {
  let tables: Record<string, Row[]>;
  beforeEach(() => {
    tables = { purchase_order_items: [], mfg_sales_order_items: [], reno_beta_line_plans: [], warehouses: [], state_warehouse_mappings: [], mrp_category_lead_times: [], mrp_supplier_category_lead_times: [] };
  });

  async function press(body: Row): Promise<{ status: number; error: unknown; keyReleased: boolean }> {
    const app = new Hono();
    app.use('*', async (c, next) => {
      const set = c.set as (k: string, v: unknown) => void;
      set('supabase', fakeSb(tables));
      set('companyId', 1);
      set('houzsUser', { id: 5, permissions_set: new Set(['*']) });
      await next();
    });
    app.route('/', mfgPurchaseOrders as unknown as Hono);
    const res = await app.request('/from-sos', { method: 'POST', body: JSON.stringify({ picks: [{ soItemId: 'line-1', qty: 1 }], ...body }) }, { DB: {} });
    const answer: { error?: unknown } = await res.json();
    return { status: res.status, error: answer.error, keyReleased: res.headers.get('Idempotency-Outcome') === 'no-write' };
  }

  test('the second buyer is refused, and can press again after refreshing', async () => {
    tables.purchase_order_items = [poLine('SUBMITTED', '2026-12-30T08:05:00.000Z')];
    expect(await press({ fromMrp: true, planAsOf: PLAN_AT })).toEqual({ status: 409, error: 'mrp_plan_stale', keyReleased: true });
  });

  /* The made-up line is not in the table, so an order that passes this check stops at the next one. */
  test.each([
    ['the PO is already in the plan', 'SUBMITTED', '2026-12-30T07:55:00.000Z', { fromMrp: true, planAsOf: PLAN_AT }],
    ['the newer PO is a draft', 'DRAFT', '2026-12-30T08:05:00.000Z', { fromMrp: true, planAsOf: PLAN_AT }],
    ['the newer PO is cancelled', 'CANCELLED', '2026-12-30T08:05:00.000Z', { fromMrp: true, planAsOf: PLAN_AT }],
    ['an open page sends no plan time', 'SUBMITTED', '2026-12-30T08:05:00.000Z', { fromMrp: true }],
    ['the order is not from MRP', 'SUBMITTED', '2026-12-30T08:05:00.000Z', { planAsOf: PLAN_AT }],
  ])('goes on when %s', async (_name, status, createdAt, body) => {
    tables.purchase_order_items = [poLine(status, createdAt)];
    expect((await press(body)).error).toBe('item_not_found');
  });
});
