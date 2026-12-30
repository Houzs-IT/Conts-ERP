// Cancelling a return after its goods were sold again took them out a second time: stock below zero.
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { patchDeliveryReturnStatusHandler } from '../src/scm/routes/delivery-returns';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

/* A cancel writes its status and its stock in one transaction; here that work runs on the same tables. */
let store: unknown;
vi.mock('../src/scm/lib/stock-post-tx', async (orig) => ({ ...(await orig<object>()), stockTxFor: () => (work: (db: unknown) => unknown) => work(store) }));

const CHAIR = { company_id: 1, warehouse_id: 'w1', item_code: 'CHAIR-1', variant_key: '', batch_no: null };
const world = (left: number) => fakeSb({
  delivery_returns: [{ id: 'dr-1', return_number: 'DR-1', company_id: 1, status: 'RECEIVED', warehouse_id: 'w1', delivery_order_id: null }],
  delivery_return_items: [{ id: 'ri-1', delivery_return_id: 'dr-1', company_id: 1, do_item_id: 'dl-1', item_code: 'CHAIR-1', description: 'Chair', qty_returned: 2, item_group: 'chair', variants: null, unit_cost_sen: 5000 }],
  delivery_order_items: [{ id: 'dl-1', so_item_id: null, delivery_order_id: 'do-1', company_id: 1 }],
  delivery_orders: [{ id: 'do-1', warehouse_id: 'w1', so_doc_no: null, company_id: 1 }],
  mfg_sales_order_items: [],
  warehouses: [{ id: 'w1', code: 'BLK', name: 'BLK', company_id: 1, is_default: true }],
  inventory_movements: [
    { ...CHAIR, id: 'm-1', movement_type: 'IN', qty: 2, product_name: 'Chair', source_doc_type: 'DR', source_doc_id: 'dr-1', source_doc_no: 'DR-1' },
    { ...CHAIR, id: 'm-2', movement_type: 'OUT', qty: 2 - left, product_name: 'Chair', source_doc_type: 'DO', source_doc_id: 'do-2', source_doc_no: 'DO-2' },
  ],
  inventory_lots: [{ ...CHAIR, id: 'l-1', qty_remaining: left }],
  entity_audit_log: [],
});

function cancel(sb: ReturnType<typeof fakeSb>) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    store = sb;
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, 1 as never);
    c.set('user' as never, { id: 'u1' } as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.patch('/:id/status', patchDeliveryReturnStatusHandler as never);
  return app.request('/dr-1/status', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'CANCELLED' }) });
}

describe('cancelling a delivery return', () => {
  test('goods sold again: refused with the sale named, nothing taken out', async () => {
    const sb = world(0);
    const res = await cancel(sb);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toContain('These goods have already left BLK on DO-2');
    expect(sb.tables.delivery_returns![0]!.status).toBe('RECEIVED');
    expect(sb.tables.inventory_movements).toHaveLength(2);
  });

  test('goods still there: cancelled', async () => {
    const sb = world(2);
    expect((await cancel(sb)).status).toBe(200);
    expect(sb.tables.delivery_returns![0]!.status).toBe('CANCELLED');
  });
});
