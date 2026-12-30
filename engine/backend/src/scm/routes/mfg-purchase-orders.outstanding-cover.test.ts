import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));
vi.mock('../../services/agents/procurement-learning', async (original) => ({
  ...(await original<object>()),
  loadLeadBuffers: async () => ({ supplierBufferDays: {}, seasonBufferDays: {} }),
}));

import { mfgPurchaseOrders } from './mfg-purchase-orders';

const line = (id: string, status: string, qty: number, more: Row = {}): Row => {
  const so = {
    doc_no: `SO-${id}`, debtor_name: 'Ms Tan', branding: null, status, on_hold: false, so_date: '2026-12-01', customer_delivery_date: null, amended_delivery_date: null,
    processing_date: null, sales_location: null, ref: null, customer_so_no: null, project_id: null, ...(more.so as Row | undefined),
  };
  return {
    id, company_id: 1, doc_no: so.doc_no, item_code: 'BED', item_group: 'mattress', description: 'Bed', qty, po_qty_picked: 0, unit_price_sen: 100, variants: null, line_suffix: null,
    cancelled: false, line_delivery_date: null, remark: null, warehouse_id: 'W1', ...more, so,
  };
};

async function picker() {
  const covered: string[] = [];
  const base = fakeSb({
    mfg_sales_order_items: [
      line('open', 'CONFIRMED', 3),
      line('ordered-in-full', 'DELIVERED', 2, { po_qty_picked: 2 }),
      line('ordered-by-mrp', 'DELIVERED', 1),
      line('delivered-not-ordered', 'DELIVERED', 1),
      line('held', 'CONFIRMED', 1, { so: { on_hold: true } }),
      line('client-buys', 'DELIVERED', 1, { item_code: 'LAMP' }),
      line('other-company', 'DELIVERED', 1, { company_id: 2 }),
    ],
    purchase_order_items: [{ id: 'p1', company_id: 1, so_item_id: 'ordered-by-mrp', qty: 1, item_code: 'BED', 'purchase_order.status': 'RECEIVED', purchase_order: { status: 'RECEIVED' } }],
    supplier_material_bindings: [{ id: 'b1', company_id: 1, material_kind: 'mfg_product', item_code: 'LAMP', is_main_supplier: true, supplier: { code: 'CUSTOMER', name: 'Client' } }],
    mfg_products: [{ id: 'm1', company_id: 1, code: 'BED', name: 'Bed', category: 'MATTRESS' }],
    warehouses: [{ id: 'W1', company_id: 1, code: 'KL', name: 'KL', is_default: true, is_active: true }],
  });
  const from = (table: string) => {
    const b = base.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const { not, in: isIn } = b;
    // The stock plan's status filters are left to its own code, which applies them again.
    b.not = (col, op, val) => (op === 'in' ? b : not(col, op, val));
    b.in = (col, vals) => { if (table === 'production_order_items') covered.push(...(vals as string[])); return isIn(col, vals); };
    return b;
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = c.set as (k: string, v: unknown) => void;
    set('supabase', { ...base, from, schema: () => ({ from }) });
    set('companyId', 1);
    set('houzsUser', { id: 5, permissions_set: new Set(['*']) });
    await next();
  });
  app.route('/', mfgPurchaseOrders as unknown as Hono);
  const res = await app.request('/outstanding-so-items', {}, { DB: {} });
  return { body: (await res.json()) as { items: Row[] }, covered };
}

test('only a line that may still be offered is checked against the purchase and production orders', async () => {
  const { body, covered } = await picker();
  expect(body.items.map((r) => [r.soItemId, r.remainingQty])).toEqual([['open', 3], ['delivered-not-ordered', 1]]);
  expect([...new Set(covered)].sort()).toEqual(['delivered-not-ordered', 'ordered-by-mrp']);
});
