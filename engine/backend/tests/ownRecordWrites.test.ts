/* Owner, 29 Dec 2026: what a person may not see they may not change. These run through the SCM app itself, so the
   mounting in scm/index.ts is what is tested. */
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';

const state = vi.hoisted(() => ({ sb: null as unknown }));
const hit = (kind: string, id: string) => ({ kind, id, label: id, sub: '', date: null, path: '' });
vi.mock('../src/services/renovation/renovationSearch', async (original) => ({
  ...(await original<object>()),
  renovationSearch: async () => ({ hits: [
    hit('sales_order', 'SO-MINE'), hit('sales_order', 'SO-THEIRS'), hit('delivery_order', DO), hit('sales_invoice', SI), hit('delivery_return', DR),
    hit('consignment_order', 'CO-MINE'), hit('consignment_order', 'CO-THEIRS'), hit('customer', 'x'),
  ], degraded: [] }),
}));
vi.mock('../src/db/supabase', async (original) => ({ ...(await original<object>()), getSupabaseService: () => state.sb }));
vi.mock('../src/services/projectBrandScope', () => ({ loadBrandSide: async () => null, brandVisibleSql: () => ({ sql: '', args: [] }) }));
vi.mock('../src/conts/access', async (original) => ({
  ...(await original<object>()),
  contsSavedAccess: async (_env: unknown, role: string) => ({ scSales: 'edit', scInvoices: 'view', scConsignment: 'view', soSeeAllOrders: role === 'finance' ? 'view' : 'none' }),
}));
vi.mock('../src/scm/lib/renovation-db', async (original) => ({ ...(await original<object>()), sqlFor: () => ({}) }));
vi.mock('../src/scm/middleware/auth', () => ({
  supabaseAuth: async (c: any, next: () => Promise<void>) => {
    const u = c.get('user');
    if (u?.id !== 'system') {
      c.set('houzsUser', u);
      c.set('user', { id: 'system', user_metadata: {} });
      c.set('supabase', state.sb);
    }
    await next();
  },
}));

import searchRoute from '../src/conts/mcp/search-route';
import { scm } from '../src/scm';

const MINE = 'staff-7';
const THEIRS = 'staff-9';
const DO = '00000000-0000-4000-8000-000000000001';
const SI = '00000000-0000-4000-8000-000000000002';
const DR = '00000000-0000-4000-8000-000000000003';
const LINE_MINE = '00000000-0000-4000-8000-000000000004';
const LINE_THEIRS = '00000000-0000-4000-8000-000000000005';
const DELIVERED = '00000000-0000-4000-8000-000000000006';
const DO_MINE = '00000000-0000-4000-8000-000000000007';

const tables = (): Record<string, Row[]> => ({
  staff: [{ id: MINE, user_id: 7 }, { id: THEIRS, user_id: 9 }],
  drivers: [{ id: 'drv-5', user_id: 5 }],
  helpers: [],
  mfg_sales_orders: [
    { doc_no: 'SO-MINE', company_id: 1, salesperson_id: MINE, access_staff_ids: [MINE], open_to_all: false, debtor_code: 'C-MINE' },
    { doc_no: 'SO-THEIRS', company_id: 1, salesperson_id: THEIRS, access_staff_ids: [THEIRS], open_to_all: false, debtor_code: 'C-THEIRS' },
  ],
  mfg_sales_order_items: [{ id: LINE_MINE, doc_no: 'SO-MINE' }, { id: LINE_THEIRS, doc_no: 'SO-THEIRS' }],
  consignment_sales_orders: [
    { doc_no: 'CO-MINE', company_id: 1, salesperson_id: MINE },
    { doc_no: 'CO-THEIRS', company_id: 1, salesperson_id: THEIRS },
  ],
  so_amendments: [],
  delivery_orders: [{ id: DO, company_id: 1, so_doc_no: 'SO-THEIRS', driver_id: 'drv-5', status: 'DRAFT' },
    { id: DO_MINE, company_id: 1, so_doc_no: 'SO-MINE', status: 'DRAFT' },
    { id: DELIVERED, company_id: 1, so_doc_no: 'SO-THEIRS', status: 'DELIVERED', do_number: 'D-1', debtor_code: 'C-THEIRS', debtor_name: 'x' }],
  delivery_order_items: [{ id: 'doi-1', company_id: 1, delivery_order_id: DELIVERED, qty: 2, item_code: 'A' }, { id: 'doi-mine', company_id: 1, delivery_order_id: DO_MINE, qty: 1, item_code: 'A' }],
  delivery_return_items: [], sales_invoice_items: [],
  delivery_order_crew: [],
  sales_invoices: [{ id: SI, company_id: 1, salesperson_id: THEIRS, status: 'DRAFT' }],
  delivery_returns: [{ id: DR, company_id: 1, salesperson_id: THEIRS, status: 'DRAFT' }],
  customer_credits: [{ debtor_code: 'C-MINE', company_id: 1, amount_sen: 100 }, { debtor_code: 'C-THEIRS', company_id: 1, amount_sen: 200 }],
});

const db = { prepare: () => { let id: unknown; const q = { bind: (a: unknown) => { id = a; return q; }, all: async () => ({ results: [{ id }] }), first: async () => null }; return q; } };

type Who = { id: number; levels?: Record<string, string>; perms?: string[] };
/* A salesperson with edit on their sales pages only. */
const seller: Who = { id: 7, levels: { 'scm.sales.orders': 'edit', 'scm.sales.delivery': 'edit', 'scm.sales.invoices': 'edit', 'scm.sales.returns': 'edit', 'scm.sales.amendments': 'edit' } };
const finance: Who = { ...seller, id: 8, perms: ['scm.so.view_all'] };
const transport: Who = { id: 6, levels: { 'scm.sales.delivery': 'edit', 'scm.transportation.drivers': 'edit' } };
const warehouse: Who = { id: 6, levels: { 'scm.sales.delivery': 'edit', 'scm.warehouse.inventory': 'edit' } };
const driver: Who = { id: 5, levels: { 'scm.sales.delivery': 'edit' } };
/* A salesperson who may look at the pages but raise nothing from them. */
const viewer: Who = { id: 7, levels: { 'scm.sales.orders': 'view', 'scm.sales.delivery': 'view', 'scm.sales.returns': 'view' } };

let held: Record<string, Row[]> = {};
const send = async (who: Who, method: string, path: string) => {
  held = tables();
  state.sb = fakeSb(held);
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('user' as never, { id: who.id, scm_l2_configured: true, page_access: who.levels ?? {}, permissions_set: new Set(who.perms ?? []) } as never);
    c.set('companyId' as never, 1 as never);
    c.set('allowedCompanyIds' as never, [1] as never);
    await next();
  });
  app.route('/api/scm', scm as never);
  const res = await app.request(`/api/scm${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' }, { DB: db } as never);
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, body, refused: res.status === 404 && body.error === 'not_found' };
};

const WRITES: Array<[string, string]> = [
  ['PATCH', `/delivery-orders-mfg/${DO}`], ['PUT', `/delivery-orders-mfg/${DO}/crew`], ['POST', `/delivery-orders-mfg/${DO}/items`],
  ['PATCH', `/delivery-orders-mfg/${DO}/items/x`], ['DELETE', `/delivery-orders-mfg/${DO}/items/x`], ['PATCH', `/delivery-orders-mfg/${DO}/status`],
  ['PATCH', `/delivery-orders-mfg/${DO}/hold`], ['POST', `/onsite-twin/do/${DO}`],
  ['PATCH', `/sales-invoices/${SI}`], ['POST', `/sales-invoices/${SI}/items`], ['PATCH', `/sales-invoices/${SI}/items/x`],
  ['DELETE', `/sales-invoices/${SI}/items/x`], ['POST', `/sales-invoices/${SI}/items/from-do/${DO}`], ['POST', `/sales-invoices/${SI}/payments`],
  ['DELETE', `/sales-invoices/${SI}/payments/x`], ['PATCH', `/sales-invoices/${SI}/status`], ['PATCH', `/sales-invoices/${SI}/payment`],
  ['PATCH', `/delivery-returns/${DR}`], ['POST', `/delivery-returns/${DR}/items`], ['PATCH', `/delivery-returns/${DR}/items/x`],
  ['DELETE', `/delivery-returns/${DR}/items/x`], ['PATCH', `/delivery-returns/${DR}/status`],
];

describe('a change by id', () => {
  for (const [method, path] of WRITES) {
    test(`${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`, async () => {
      expect((await send(seller, method, path)).refused).toBe(true);
      expect((await send(finance, method, path)).refused).toBe(false);
    });
  }
  test('a line is changed only through the delivery order it is on', async () => {
    for (const method of ['PATCH', 'DELETE']) {
      expect((await send(seller, method, `/delivery-orders-mfg/${DO_MINE}/items/doi-1`)).status).toBe(404);
      expect(held.delivery_order_items.find((l) => l.id === 'doi-1')?.qty).toBe(2);
      expect((await send(seller, method, `/delivery-orders-mfg/${DO_MINE}/items/doi-mine`)).status).not.toBe(404);
    }
  });
  test('an id written without dashes is the same record', async () => {
    expect((await send(seller, 'PATCH', `/sales-invoices/${SI.replace(/-/g, '')}/status`)).status).toBe(404);
  });
  test('transport, the warehouse and the crewed driver keep working on a delivery', async () => {
    for (const who of [transport, warehouse, driver]) expect((await send(who, 'PUT', `/delivery-orders-mfg/${DO}/crew`)).refused).toBe(false);
  });
  test('transport does not get another salesperson\'s invoice', async () => {
    expect((await send({ id: 6, levels: { ...transport.levels, 'scm.sales.invoices': 'edit' } }, 'PATCH', `/sales-invoices/${SI}/status`)).refused).toBe(true);
  });
});

describe('customer credit', () => {
  test('a salesperson reads their own customers\' only', async () => {
    expect((await send(seller, 'GET', '/mfg-sales-orders/customer-credit/C-THEIRS')).body.balanceSen).toBe(0);
    expect((await send(seller, 'GET', '/mfg-sales-orders/customer-credit/C-MINE')).body.balanceSen).toBe(100);
    expect((await send(finance, 'GET', '/mfg-sales-orders/customer-credit/C-THEIRS')).body.balanceSen).toBe(200);
  });
});

/* The search the AI connector reads (its search and get_document). */
describe('record search', () => {
  const search = async (role: string) => {
    state.sb = fakeSb(tables());
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user' as never, { id: 7, role_name: role, permissions: [] } as never);
      c.set('companyId' as never, 1 as never);
      c.set('allowedCompanyIds' as never, [1] as never);
      await next();
    });
    app.route('/', searchRoute as never);
    const res = await app.request('/?q=abc', {}, { DB: db } as never);
    return ((await res.json()) as { hits: Array<{ id: string }> }).hits.map((h) => h.id);
  };
  test('a salesperson finds their own sales documents, and the rest as before', async () => {
    expect(await search('seller')).toEqual(['SO-MINE', 'CO-MINE', 'x']);
  });
  test('whoever sees every order finds them all', async () => {
    expect(await search('finance')).toHaveLength(8);
  });
});

describe('line status picker and return picker', () => {
  test('someone who only views sales reads the lines of their own orders', async () => {
    const path = `/renovation-doc-trail/lines?ids=${LINE_MINE},${LINE_THEIRS}`;
    expect(Object.keys((await send(viewer, 'GET', path)).body.lines ?? {})).toEqual([LINE_MINE]);
    expect(Object.keys((await send(finance, 'GET', path)).body.lines ?? {})).toEqual([LINE_MINE, LINE_THEIRS]);
  });
  test('someone who only views sales is offered no other salesperson\'s delivery lines', async () => {
    const offered = async (who: Who) => ((await send(who, 'GET', `/delivery-returns/returnable-do-lines?doIds=${DELIVERED}`)).body.lines ?? []).map((l: { deliveryOrderId: string }) => l.deliveryOrderId);
    expect(await offered(viewer)).toEqual([]);
    expect(await offered(finance)).toEqual([DELIVERED]);
  });
});

describe('a variation order', () => {
  test('is raised only on an order the salesperson may see', async () => {
    const quoting: Who = { ...seller, perms: ['scm.renovation.quote'] };
    const theirs = await send(quoting, 'POST', '/renovation/sales-orders/SO-THEIRS/variation-orders');
    expect([theirs.status, theirs.body.error]).toEqual([404, 'so_not_found']);
    expect((await send(quoting, 'POST', '/renovation/sales-orders/SO-MINE/variation-orders')).body.error).not.toBe('so_not_found');
  });
});
