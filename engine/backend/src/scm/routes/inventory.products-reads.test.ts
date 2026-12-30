import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));

import { inventory } from './inventory';

const world = (): Record<string, Row[]> => ({
  v_inventory_product_totals: [{ company_id: 1, item_code: 'BED', product_name: 'Bed', category: 'MATTRESS', total_qty: 6 }],
  warehouses: [{ id: 'KL', company_id: 1, type: 'warehouse' }, { id: 'SHOW', company_id: 1, type: 'showroom' }],
  inventory_balances: [
    { company_id: 1, item_code: 'BED', warehouse_id: 'KL', variant_key: '', qty: 4 },
    { company_id: 1, item_code: 'BED', warehouse_id: 'SHOW', variant_key: '', qty: 2 },
    { company_id: 2, item_code: 'BED', warehouse_id: 'SHOW', variant_key: '', qty: 9 },
  ],
  v_inventory_lots_open: [{ id: 'lot', company_id: 1, item_code: 'BED', warehouse_id: 'KL', received_at: '2026-12-01', qty_remaining: 6, remaining_value_sen: 600, source_doc_type: 'GRN', source_doc_no: 'GRN-1' }],
  mfg_sales_order_items: [{ id: 'l1', company_id: 1, item_code: 'BED', warehouse_id: 'KL', qty: 5, cancelled: false, line_delivery_date: '2027-01-01', so: { status: 'CONFIRMED', customer_delivery_date: null } }],
  delivery_order_items: [{ id: 'd1', so_item_id: 'l1', qty: 2, delivery_order_id: 'DO1' }],
  delivery_orders: [{ id: 'DO1', status: 'DELIVERED' }],
});

async function ask(path: string, fail?: string) {
  const sent: string[] = [];
  let sentBeforeTotals: string[] = [];
  const base = fakeSb(world());
  const from = (table: string) => {
    const b = base.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const { then } = b;
    b.not = () => b; // the open-order filter; every order here is open
    b.then = async (ok) => {
      sent.push(table);
      // The totals are the slowest read of the list.
      for (let i = 0; i < (table === 'v_inventory_product_totals' ? 20 : 1); i += 1) await new Promise((r) => setTimeout(r, 1));
      if (table === 'v_inventory_product_totals') sentBeforeTotals = [...sent];
      return (ok as (answer: unknown) => unknown)(table === fail ? { data: null, error: { message: 'down' } } : await new Promise((r) => { then(r); }));
    };
    return b;
  };
  const app = new Hono();
  app.onError((e, c) => (e instanceof HTTPException ? e.getResponse() : c.json({ error: e.message }, 500))); // as index.ts does
  app.use('*', async (c, next) => {
    const set = c.set as (k: string, v: unknown) => void;
    set('supabase', { ...base, from, schema: () => ({ from }) });
    set('companyId', 1);
    set('houzsUser', { id: 5, permissions_set: new Set(['*']) });
    await next();
  });
  app.route('/', inventory as unknown as Hono);
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as { products?: Row[]; error?: string }, sentBeforeTotals };
}

test('the whole list reads its balances and deliveries beside the totals, and the figures hold', async () => {
  const { body, sentBeforeTotals } = await ask('/products');
  expect(sentBeforeTotals).toEqual(expect.arrayContaining(['inventory_balances', 'delivery_orders']));
  expect(body.products).toMatchObject([{ item_code: 'BED', total_qty: 6, movement_qty: 6, committed_scheduled: 3, available_qty: 3, surplus_qty: 3, sellable_surplus_qty: 1, non_selling_qty: 2 }]);
});

test("one warehouse reads that warehouse's balances", async () => {
  const { body } = await ask('/products?warehouseId=KL');
  expect(body.products).toMatchObject([{ item_code: 'BED', movement_qty: 4, non_selling_qty: 0 }]);
});

// Read as nothing, a failed read showed 0 in stock, or shipped goods as still reserved.
test.each(['inventory_balances', 'warehouses', 'mfg_sales_order_items', 'delivery_order_items', 'delivery_orders', 'purchase_order_items', 'v_inventory_lots_open'])(
  'a failed read of %s says the stock list could not load, for the whole list and for a search',
  async (table) => {
    for (const path of ['/products', '/products?search=BED']) {
      const { status, body } = await ask(path, table);
      expect([path, status, body.error]).toEqual([path, 500, 'load_failed']);
    }
  },
);
