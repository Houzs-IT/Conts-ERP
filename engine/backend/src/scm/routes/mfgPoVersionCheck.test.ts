// Two buyers with one PO open: the second Save sent its whole header and put back what the first had just saved.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const CALLER = { id: 'u1', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } satisfies User;

const LOADED = '2026-11-03T02:00:00.123456+00:00';
const sb = fakeSb({ purchase_orders: [], purchase_order_items: [], grns: [], grn_items: [], app_config: [], entity_audit_log: [] });
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));
const { mfgPurchaseOrders } = await import('./mfg-purchase-orders');

const po = () => (sb.tables.purchase_orders![0] ?? {}) as Row;

function patch(body: Record<string, unknown>) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', 1);
    await next();
  });
  app.route('/', mfgPurchaseOrders);
  return app.request('/po-1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

beforeEach(() => {
  sb.tables.entity_audit_log = [];
  sb.tables.purchase_orders = [{ id: 'po-1', po_number: 'PO-1', status: 'SUBMITTED', company_id: 1, currency: 'MYR', notes: 'first buyer', supplier_id: 'sup-1', updated_at: LOADED }];
});

describe('PATCH purchase order header: the version the editor loaded', () => {
  it('an older screen is refused and nothing is written', async () => {
    const res = await patch({ notes: 'second buyer', expectedUpdatedAt: '2026-11-03T01:00:00+00:00' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'po_version_conflict' });
    expect(po()).toMatchObject({ notes: 'first buyer', updated_at: LOADED });
  });

  it('the current screen saves', async () => {
    expect((await patch({ notes: 'second buyer', expectedUpdatedAt: LOADED })).status).toBe(200);
    expect(po().notes).toBe('second buyer');
  });

  it('a caller that sends no version still saves', async () => {
    expect((await patch({ notes: 'connector' })).status).toBe(200);
    expect(po().notes).toBe('connector');
  });

  it('a version on its own moves the PO on, so the next older screen is refused, and leaves no history row', async () => {
    expect((await patch({ expectedUpdatedAt: LOADED })).status).toBe(200);
    expect(po().updated_at).not.toBe(LOADED);
    expect(sb.tables.entity_audit_log).toEqual([]);
    expect((await patch({ expectedUpdatedAt: LOADED })).status).toBe(409);
  });
});
