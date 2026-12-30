// Two steps of a production order that left something behind when they stopped half way: a Start whose stock left but whose
// time was never written (Cancel then kept the stock out), and a raw-material PO saved without its link to the material.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono, type Context } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const order = (extra: Row = {}): Row => ({ id: 'o1', company_id: 1, po_number: 'TC-PRO-1', status: 'SUBMITTED', on_hold: false, source_po_id: null, purchase_location_id: 'w', project_id: 7, actual_start_at: null, start_lock_at: null, completion_grn_id: null, completion_do_id: null, completion_step: null, ...extra });
const seed = (o: Row = order()) => fakeSb({
  production_orders: [o],
  production_order_materials: [{ id: 'm1', company_id: 1, production_order_id: 'o1', item_code: 'PLY', description: 'Plywood', qty_needed: 3, qty_issued: 0, qty_returned: 0, qty_issued_short: 0, warehouse_id: null, delivery_date: null, order: o }],
  production_order_workers: [], production_time_entries: [], entity_audit_log: [], purchase_order_items: [],
  inventory_movements: [{ id: 'mv1', company_id: 1, source_doc_type: 'PRODUCTION_ORDER', source_doc_id: 'm1', source_doc_no: 'TC-PRO-1', movement_type: 'OUT', warehouse_id: 'w', item_code: 'PLY', variant_key: '', batch_no: null, product_name: 'Plywood', qty: 3, unit_cost_sen: 500 }],
  warehouses: [{ id: 'w', company_id: 1, code: 'MAIN', is_default: true, is_active: true }],
  suppliers: [{ id: 's1', company_id: 1, code: 'TIMBER' }],
  mfg_products: [{ id: 'p1', company_id: 1, code: 'PLY', name: 'Plywood', cost_price_sen: 500 }],
  supplier_material_bindings: [{ id: 'b1', company_id: 1, item_code: 'PLY', supplier_id: 's1', unit_price_sen: 450, material_kind: 'mfg_product', is_main_supplier: true, is_active: true }],
});
let sb = seed();
const poBodies: Array<Record<string, unknown>> = [];
vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('./mfg-purchase-orders', async (original) => ({
  ...(await original<typeof import('./mfg-purchase-orders')>()),
  createMfgPurchaseOrderHandler: async (c: Context) => { poBodies.push(await c.req.json()); return c.json({ id: 'po-new', poNumber: 'PO-1' }, 201); },
}));
const { productionOrders } = await import('./production-orders');

const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => {
  c.set('supabase', sb as unknown as Variables['supabase']);
  c.set('companyId', 1);
  c.set('user', { id: 'staff' } as unknown as User);
  c.set('houzsUser', { id: 9, name: 'Mei', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
  await next();
});
app.route('/', productionOrders);
const send = (method: string, path: string, body: unknown) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Env);
const stockOut = () => sb.tables.inventory_movements!.reduce((n, m) => n + (m.movement_type === 'OUT' ? 1 : -1) * Number(m.qty), 0);
beforeEach(() => { sb = seed(); poBodies.length = 0; });

describe('cancelling a production order', () => {
  it('gives back the stock of a Start that stopped half way', async () => {
    expect((await send('PATCH', '/o1/cancel', { reason: 'customer changed' })).status).toBe(200);
    expect(stockOut()).toBe(0);
    expect(sb.tables.production_orders![0]).toMatchObject({ status: 'CANCELLED', start_lock_at: null });
  });

  it('waits while Start is running', async () => {
    sb = seed(order({ start_lock_at: new Date().toISOString() }));
    const res = await send('PATCH', '/o1/cancel', { reason: 'customer changed' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'already_running' });
    expect(sb.tables.production_orders![0]!.status).toBe('SUBMITTED');
    expect(stockOut()).toBe(3);
  });
});

describe('ordering raw materials from MRP', () => {
  it('names the material on the PO line, so the PO is saved with its link', async () => {
    const res = await send('POST', '/material-pos', { picks: [{ materialId: 'm1', qty: 3, supplierId: 's1' }], mode: 'combined' });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    expect(poBodies).toHaveLength(1);
    expect(poBodies[0]!.items).toMatchObject([{ productionMaterialId: 'm1', itemCode: 'PLY', qty: 3 }]);
  });
});
