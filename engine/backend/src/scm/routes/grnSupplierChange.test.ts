// Changing the supplier of a receipt that holds another supplier's PO lines would put those goods on the wrong bill.
import { beforeEach, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const sb = Object.assign(fakeSb({
  grns: [], entity_audit_log: [], app_config: [],
  grn_items: [{ id: 'li-1', company_id: 1, grn_id: 'grn-1', purchase_order_item_id: 'poi-a', invoiced_qty: 0, returned_qty: 0 }],
  purchase_order_items: [{ id: 'poi-a', company_id: 1, po: { po_number: 'PO-A', supplier_id: 'sup-a' } }],
}), { rpc: async () => ({ data: true, error: null }) });
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));
const { grns } = await import('./grns');

const CALLER = { id: 'u1', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } satisfies User;

const change = (supplierId: string) => {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', 1);
    c.set('supabase', sb as unknown as Variables['supabase']);
    await next();
  });
  app.route('/', grns);
  return app.request('/grn-1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ supplierId }) });
};
const receipt = (supplierId: string) => { sb.tables.grns = [{ id: 'grn-1', grn_number: 'GRN-1', status: 'POSTED', company_id: 1, supplier_id: supplierId, warehouse_id: 'wh-1', currency: 'MYR', exchange_rate: 1 }]; };

beforeEach(() => receipt('sup-a'));

it('is refused with the purchase order named, and nothing is written', async () => {
  const res = await change('sup-b');
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: 'po_supplier_mismatch', poNumber: 'PO-A' });
  expect(sb.tables.grns![0]!.supplier_id).toBe('sup-a');
});

it('to the supplier of the lines it holds is saved', async () => {
  receipt('sup-b');
  expect((await change('sup-a')).status).toBe(200);
  expect(sb.tables.grns![0]!.supplier_id).toBe('sup-a');
});
