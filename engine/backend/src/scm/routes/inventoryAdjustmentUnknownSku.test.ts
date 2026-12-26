// Experience walk W4-18: a stock adjustment took "ACC-HKA-LONG" (the SKU is ACC-HKA-LONGPILLOW) and saved the piece
// under a code no screen shows. Only a catalogued SKU takes stock (owner decision C6): an unknown code is refused
// before anything is written, on create and on an edit that brings in a new code.
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const tables: Record<string, Row[]> = {
  mfg_products: [{ code: 'ACC-HKA-LONGPILLOW', company_id: 1, status: 'ACTIVE' }],
  warehouses: [{ id: 'wh-1', company_id: 1, code: 'KL', is_default: true }],
  stock_adjustments: [{ id: 'sa-1', company_id: 1, adjustment_no: 'TC-SA-2612-001', warehouse_id: 'wh-1', notes: null, created_by: 'staff', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' }],
  stock_adjustment_lines: [{ id: 'sal-1', stock_adjustment_id: 'sa-1', line_no: 1, item_code: 'ACC-HKA-LONGPILLOW', qty: 1, reason_code: 'FOUND', product_name: null, variants: null, description2: null }],
  inventory_movements: [], inventory_lots: [], v_inventory_lots_open: [], entity_audit_log: [], app_config: [],
};
const sb = Object.assign(fakeSb(tables), { rpc: async () => ({ data: true, error: null }) });
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const CALLER = { id: '7', email: 'store@example.test', app_metadata: {}, user_metadata: { name: 'Store' }, aud: 'authenticated', created_at: '' } as unknown as User;
const { inventoryAdjustments } = await import('./inventory-adjustments');

function send(method: 'POST' | 'PATCH', path: string, body: unknown) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => { c.set('user', CALLER); c.set('companyId', 1); c.set('supabase', sb as unknown as Variables['supabase']); await next(); });
  app.route('/', inventoryAdjustments);
  return app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

describe('a stock adjustment takes only SKUs', () => {
  it('create: an unknown code is refused with the sentence, and no document or stock movement is written', async () => {
    const before = tables.stock_adjustments.length;
    const res = await send('POST', '/', { warehouseId: 'wh-1', lines: [{ itemCode: 'ACC-HKA-LONG', qty: 1, reasonCode: 'FOUND', unitCostSen: 1000 }] });
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string; message: string; unknown: string[] };
    expect(body.error).toBe('unknown_item_code');
    expect(body.message).toBe('ACC-HKA-LONG is not a SKU. Pick one from the list.');
    expect(body.unknown).toEqual(['ACC-HKA-LONG']);
    expect(tables.stock_adjustments).toHaveLength(before);
    expect(tables.inventory_movements).toHaveLength(0);
  });

  it('two unknown codes are named together', async () => {
    const res = await send('POST', '/', { warehouseId: 'wh-1', lines: [
      { itemCode: 'ACC-HKA-LONG', qty: 1, reasonCode: 'FOUND', unitCostSen: 1000 },
      { itemCode: 'NOPE-1', qty: 1, reasonCode: 'FOUND', unitCostSen: 1000 },
    ] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe('ACC-HKA-LONG and NOPE-1 are not SKUs. Pick them from the list.');
  });

  it('edit: a new unknown code is refused and the document is left as it was', async () => {
    const res = await send('PATCH', '/sa-1', {
      expectedUpdatedAt: '2026-12-20T00:00:00Z',
      lines: [
        { itemCode: 'ACC-HKA-LONGPILLOW', qty: 1, reasonCode: 'FOUND' },
        { itemCode: 'ACC-HKA-LONG', qty: 1, reasonCode: 'FOUND', unitCostSen: 1000 },
      ],
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe('ACC-HKA-LONG is not a SKU. Pick one from the list.');
    expect(tables.stock_adjustment_lines).toHaveLength(1);
    expect(tables.inventory_movements).toHaveLength(0);
  });
});
