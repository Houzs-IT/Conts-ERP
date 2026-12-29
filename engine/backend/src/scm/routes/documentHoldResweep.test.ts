// The allocation sweep gives a held Sales Order no stock, so putting one on hold, or taking it off, has to start a sweep;
// otherwise the stock stays where it was until some unrelated save. Drives the real shared hold handler.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const CALLER = { id: 'u1', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } satisfies User;

const defer = vi.fn((_c: unknown, _sb: unknown, _where: string) => {});
vi.mock('../lib/stock-allocation-job', () => ({ deferAllocationRecompute: (c: unknown, sb: unknown, where: string) => defer(c, sb, where) }));

const { mountHoldRoute } = await import('./document-hold-routes');

const sb = fakeSb({ mfg_sales_orders: [], purchase_orders: [] });

function hold(doc: 'so' | 'po', key: string, onHold: boolean) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb as unknown as Variables['supabase']);
    c.set('companyId', 1);
    c.set('user', CALLER);
    await next();
  });
  mountHoldRoute(app, doc);
  return app.request(`/${key}/hold`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ onHold, reason: 'customer asked' }) });
}

beforeEach(() => {
  defer.mockClear();
  sb.tables.mfg_sales_orders = [{ doc_no: 'SO-1', status: 'CONFIRMED', company_id: 1, on_hold: false }];
  sb.tables.purchase_orders = [{ id: 'po-1', po_number: 'PO-1', status: 'SUBMITTED', company_id: 1, on_hold: false }];
});

describe('a Sales Order hold starts a stock allocation sweep', () => {
  it.each([true, false])('on hold: %s', async (onHold) => {
    sb.tables.mfg_sales_orders![0]!.on_hold = !onHold;
    expect((await hold('so', 'SO-1', onHold)).status).toBe(200);
    expect(sb.tables.mfg_sales_orders![0]!.on_hold).toBe(onHold);
    expect(defer).toHaveBeenCalledTimes(1);
  });

  it('an order of another company is not found and starts nothing', async () => {
    sb.tables.mfg_sales_orders![0]!.company_id = 2;
    expect((await hold('so', 'SO-1', true)).status).toBe(404);
    expect(defer).not.toHaveBeenCalled();
  });

  it('a Purchase Order hold starts none', async () => {
    expect((await hold('po', 'po-1', true)).status).toBe(200);
    expect(defer).not.toHaveBeenCalled();
  });
});
