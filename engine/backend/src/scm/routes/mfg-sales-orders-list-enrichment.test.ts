import { Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { clearListMemo } from '../lib/mrp-list-memo';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));
vi.mock('../lib/salesScope', async (original) => ({ ...(await original<object>()), resolveSalesScopeIds: async () => scope }));
vi.mock('../../services/agents/procurement-learning', async (original) => ({
  ...(await original<object>()),
  loadLeadBuffers: async () => ({ supplierBufferDays: {}, seasonBufferDays: {} }),
}));

import { mfgSalesOrdersListEnrichment } from './mfg-sales-orders-list-enrichment';

const CO = 1;
let scope: string[] | null = null;
type Row = Record<string, unknown>;

const order = (doc: string, more: Row = {}): Row => ({
  id: `h-${doc}`, doc_no: doc, company_id: CO, status: 'CONFIRMED', on_hold: false, so_date: '2026-12-01', delivery_state: null, amended_delivery_date: null,
  customer_delivery_date: '2027-01-10', processing_date: '2026-12-05', salesperson_id: 'me', access_staff_ids: ['me'], open_to_all: false, project_id: null, ...more,
});
const line = (id: string, so: Row, code: string, qty: number): Row => ({
  id, doc_no: so.doc_no, company_id: so.company_id, item_code: code, description: code, item_group: 'mattress', variants: null, qty, warehouse_id: 'W1',
  line_delivery_date: null, line_no: 1, created_at: '2026-12-01T00:00:00Z', cancelled: false, stock_status: 'PENDING', allocated_batch_no: null, so,
});

function world() {
  const orders = [order('SO-1'), order('SO-2'), order('SO-OTHER', { salesperson_id: 'x', access_staff_ids: ['x'] }), order('SO-CO2', { company_id: 2 })];
  const byDoc = Object.fromEntries(orders.map((o) => [o.doc_no, o]));
  return {
    mfg_sales_orders: orders,
    mfg_sales_order_items: [line('l1', byDoc['SO-1']!, 'A', 2), line('l2', byDoc['SO-2']!, 'B', 1), line('l3', byDoc['SO-OTHER']!, 'A', 1), line('l4', byDoc['SO-CO2']!, 'A', 1)],
    mfg_products: [{ id: 'p1', company_id: CO, code: 'A', name: 'A', category: 'MATTRESS' }, { id: 'p2', company_id: CO, code: 'B', name: 'B', category: 'MATTRESS' }],
    warehouses: [{ id: 'W1', company_id: CO, code: 'KL', name: 'KL', type: null, is_default: true, is_active: true }],
    inventory_balances: [{ company_id: CO, item_code: 'A', warehouse_id: 'W1', variant_key: '', qty: 2 }],
    inventory_lots: [{ id: 'lot1', company_id: CO, warehouse_id: 'W1', item_code: 'A', variant_key: '', qty_remaining: 2, batch_no: 'PO-9', source_doc_type: 'GRN', source_doc_id: null, received_at: '2026-12-02' }],
  };
}

/** The table of each read, in the order they were sent; the plan's own `not in` status filters are left to its code. */
function client(asked: string[]) {
  const base = fakeSb(world());
  const wrap = (table: string) => {
    const b = base.from(table) as Record<string, unknown>;
    const not = b.not as (...a: unknown[]) => unknown;
    b.not = (col: string, op: string, val: unknown) => (op === 'in' ? b : not(col, op, val));
    const then = b.then as (...a: unknown[]) => unknown;
    b.then = (...a: unknown[]) => { asked.push(table); return then(...a); };
    return b;
  };
  return { ...base, from: wrap, schema: () => ({ from: wrap }) };
}

async function ask(docNos: string) {
  const asked: string[] = [];
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = c.set as (k: string, v: unknown) => void;
    set('supabase', client(asked)); set('companyId', CO); set('houzsUser', { id: 5, permissions_set: new Set() });
    await next();
  });
  app.route('/', mfgSalesOrdersListEnrichment as unknown as Hono);
  const res = await app.request(`/list-mrp-enrichment?docNos=${docNos}`, {}, { DB: {} });
  return { status: res.status, body: (await res.json()) as { enrichment: Record<string, Record<string, unknown>> }, asked };
}

beforeEach(() => { clearListMemo(); scope = null; });

test('says the stock state of the orders asked for', async () => {
  const { status, body } = await ask('SO-1,SO-2');
  expect(status).toBe(200);
  expect(body).toMatchInlineSnapshot(`
    {
      "enrichment": {
        "SO-1": {
          "isMainReady": true,
          "planningState": "PENDING_SCHEDULE",
          "sourcePoAdj": false,
          "sourcePoReady": [
            "PO-9",
          ],
          "stockRemark": "READY",
        },
        "SO-2": {
          "isMainReady": false,
          "planningState": "PENDING_DELIVERY",
          "sourcePoAdj": false,
          "sourcePoReady": [],
          "stockRemark": "",
        },
      },
    }
  `);
});

test('starts the plan without waiting for the orders to be read', async () => {
  const { asked } = await ask('SO-1');
  expect(asked.indexOf('purchase_order_items')).toBeGreaterThanOrEqual(0);
  expect(asked.indexOf('purchase_order_items')).toBeLessThan(asked.indexOf('mfg_sales_orders'));
});

test('answers nothing for an order of another company or outside the person\'s sales scope', async () => {
  scope = ['me'];
  expect(Object.keys((await ask('SO-1,SO-OTHER,SO-CO2')).body.enrichment)).toEqual(['SO-1']);
  expect((await ask('SO-OTHER,SO-CO2')).body).toEqual({ enrichment: {} });
});
