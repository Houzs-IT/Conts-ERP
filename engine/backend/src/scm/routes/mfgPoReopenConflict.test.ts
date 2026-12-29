// The Reopen button itself: a cancelled PO whose Sales Order line was bought elsewhere stays cancelled.
import { expect, it } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';
import { reopenPurchaseOrderHandler } from './mfg-purchase-orders';

const CALLER = { id: 'u1', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } satisfies User;

it('is refused by name and leaves the PO cancelled', async () => {
  const line = (id: string, poId: string, status: string) => ({ id, company_id: 1, purchase_order_id: poId, so_item_id: 'so-line', qty: 4, warehouse_id: 'w1', po: { po_number: poId, status } });
  const sb = fakeSb({
    purchase_orders: [{ id: 'PO-1', po_number: 'PO-1', company_id: 1, status: 'CANCELLED', linked_ac_docno: null, purchase_location_id: 'w1' }],
    purchase_order_items: [line('a', 'PO-1', 'CANCELLED'), line('b', 'PO-2', 'SUBMITTED')],
    purchase_order_item_allocations: [],
    mfg_sales_order_items: [{ id: 'so-line', company_id: 1, doc_no: 'SO-1', item_code: 'TABLE', qty: 4 }],
    entity_audit_log: [],
  });
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb as unknown as Variables['supabase']);
    c.set('companyId', 1);
    c.set('user', CALLER);
    await next();
  });
  app.patch('/:id/reopen', reopenPurchaseOrderHandler);
  const res = await app.request('/PO-1/reopen', { method: 'PATCH' });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: 'so_line_on_other_po', soDocNo: 'SO-1', otherPoNumber: 'PO-2' });
  expect(sb.tables.purchase_orders![0]!.status).toBe('CANCELLED');
});
