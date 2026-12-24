import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';
import { deliveryPlanningBoardHandler } from './delivery-planning';

const so = (docNo: string, companyId: number): Row => ({
  doc_no: docNo,
  company_id: companyId,
  debtor_code: 'C1',
  debtor_name: 'A Customer',
  status: 'CONFIRMED',
  delivery_state: null,
  customer_state: 'Selangor',
  customer_country: 'Malaysia',
  customer_delivery_date: '2026-09-01',
  processing_date: '2026-08-20',
  local_total_sen: 100_000,
  balance_sen: 0,
});

const soLine = (docNo: string, id: string): Row => ({
  id,
  doc_no: docNo,
  item_code: 'SOFA-1',
  item_group: 'SOFA',
  qty: 1,
  cancelled: false,
  stock_status: 'READY',
  line_no: 1,
  created_at: '2026-08-01T00:00:00.000Z',
});

function blankErrorBuilder(): unknown {
  const q: Record<string, unknown> = {};
  const self = new Proxy(q, {
    get: (_t, prop) =>
      prop === 'then'
        ? (resolve: (v: unknown) => unknown) =>
            Promise.resolve({ data: null, error: { message: '', code: '', details: '', hint: '' } }).then(resolve)
        : () => self,
  });
  return self;
}

function harness(opts: {
  allowedCompanyIds?: number[];
  missing?: Record<string, string[]>;
  blankErrorOn?: string;
}) {
  const sb = fakeSb(
    {
      warehouses: [],
      mfg_sales_orders: [so('HC-SO-2608-001', 1), so('HC-SO-2608-002', 2)],
      mfg_sales_order_items: [soLine('HC-SO-2608-001', 'li-1'), soLine('HC-SO-2608-002', 'li-2')],
      delivery_order_items: [],
      delivery_orders: [],
    },
    opts.missing ?? {},
  );
  const client = opts.blankErrorOn
    ? { from: (t: string) => (t === opts.blankErrorOn ? blankErrorBuilder() : sb.from(t)) }
    : sb;
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('supabase', client as unknown as Variables['supabase']);
    c.set('companyId', 1 as Variables['companyId']);
    c.set('allowedCompanyIds', opts.allowedCompanyIds as Variables['allowedCompanyIds']);
    c.set('user', { id: 'u1' } as unknown as Variables['user']);
    c.set('houzsUser', {
      id: 9,
      name: 'Tester',
      permissions_set: new Set(['*']),
    } as unknown as Variables['houzsUser']);
    await next();
  });
  app.get('/delivery-planning', deliveryPlanningBoardHandler);
  return app;
}

interface Body {
  error?: string;
  stage?: string;
  reason?: string;
  orders?: Array<{ so_doc_no: string; company_code: string | null }>;
}

const get = async (app: ReturnType<typeof harness>, qs = '') => {
  const res = await app.request(`/delivery-planning${qs}`);
  return { status: res.status, body: (await res.json()) as Body };
};

describe('GET /delivery-planning — a failed read says which one', () => {
  it('answers load_failed + the stage code when the delivered-sum read fails', async () => {
    const app = harness({ missing: { delivery_order_items: ['so_item_id'] } });
    const { status, body } = await get(app);

    expect(status).toBe(500);
    expect(body.error).toBe('load_failed');
    expect(body.stage).toBe('delivered_sum');
    expect(body.orders).toBeUndefined();
  });

  it('does not put the raw driver text in front of the operator', async () => {
    const app = harness({ missing: { delivery_order_items: ['so_item_id'] } });
    const { body } = await get(app);

    expect(body.reason).toBeTruthy();
    expect(body.reason).not.toMatch(/42703|does not exist|delivery_order_items/);
    expect((body.reason ?? '').length).toBeLessThan(200);
  });

  it('is still diagnosable when the driver error has NO message at all', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = harness({ blankErrorOn: 'delivery_order_items' });
    const { status, body } = await get(app);
    const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    spy.mockRestore();

    expect(status).toBe(500);
    expect(body.stage).toBe('delivered_sum');
    expect(logged).toContain('message=<empty>');
    expect(logged).toMatch(/in_list_size=\d+/);
  });

  it('serves the board when that read is healthy', async () => {
    const { status, body } = await get(harness({}));

    expect(status).toBe(200);
    expect(body.error).toBeUndefined();
    expect((body.orders ?? []).map((o) => o.so_doc_no).sort()).toEqual([
      'HC-SO-2608-001',
      'HC-SO-2608-002',
    ]);
  });
});

describe('GET /delivery-planning — cross-company means GRANTED companies', () => {
  it('shows only the caller\'s companies, not every company on the platform', async () => {
    const { status, body } = await get(harness({ allowedCompanyIds: [2] }));

    expect(status).toBe(200);
    expect((body.orders ?? []).map((o) => o.so_doc_no)).toEqual(['HC-SO-2608-002']);
  });

  it('still widens to every granted company for a two-company caller', async () => {
    const { body } = await get(harness({ allowedCompanyIds: [1, 2] }));

    expect((body.orders ?? []).map((o) => o.so_doc_no).sort()).toEqual([
      'HC-SO-2608-001',
      'HC-SO-2608-002',
    ]);
  });

  it('degrades to no predicate when the company context is unresolved', async () => {
    const { body } = await get(harness({ allowedCompanyIds: undefined }));

    expect((body.orders ?? []).length).toBe(2);
  });
});
