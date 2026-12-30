import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));

import { deliveryOrdersMfg } from './delivery-orders-mfg';
import { grns } from './grns';
import { mfgSalesOrders } from './mfg-sales-orders';
import { productionOrders } from './production-orders';

const ofCompany = (company_id: number): Record<string, Row[]> => {
  const n = String(company_id);
  const so = { doc_no: `SO-${n}`, company_id, status: 'CONFIRMED', on_hold: false, so_date: '2026-12-01', local_total_sen: 900, paid_total_sen: 0, balance_sen_live: 900 };
  return {
    mfg_sales_orders: [so],
    mfg_sales_orders_with_payment_totals: [so],
    mfg_sales_order_items: [{ id: `l${n}`, company_id, doc_no: `SO-${n}`, item_code: 'BED', item_group: 'bedframe', qty: 2, cancelled: false }],
    delivery_orders: [{
      id: `d${n}`, company_id, do_number: `DO-${n}`, so_doc_no: `SO-${n}`, status: 'DELIVERED', do_date: '2026-12-02', do_list_type: 'furniture', on_hold: false, warehouse_id: 'W1',
      salesperson_id: 'st1', total_cost_sen: 400, local_total_sen: 900,
    }],
    delivery_order_items: [{ id: `dl${n}`, company_id, delivery_order_id: `d${n}`, so_item_id: `l${n}`, item_code: 'BED', item_group: 'bedframe', qty: 1, line_no: 1 }],
    purchase_order_items: [{ id: `pl${n}`, company_id, purchase_order_id: `p${n}`, so_item_id: `l${n}`, item_code: 'BED', qty: 1 }],
    purchase_orders: [{ id: `p${n}`, company_id, po_number: `PO-${n}`, status: 'RECEIVED' }],
    grns: [{ id: `g${n}`, company_id, grn_number: `GRN-${n}`, status: 'POSTED', received_at: '2026-12-01', total_sen: 300, on_hold: false, warehouse_id: 'W1' }],
    grn_items: [{ id: `gl${n}`, company_id, grn_id: `g${n}`, purchase_order_item_id: `pl${n}`, item_code: 'BED', qty_accepted: 1, qty_received: 1, invoiced_qty: 1, returned_qty: 0 }],
    purchase_invoice_items: [{ id: `il${n}`, company_id, purchase_invoice_id: `i${n}`, grn_item_id: `gl${n}`, qty: 1 }],
    purchase_invoices: [{ id: `i${n}`, company_id, invoice_number: `PI-${n}`, status: 'POSTED' }],
    production_orders: [{ id: `w${n}`, company_id, po_number: `PRO-${n}`, status: 'SUBMITTED', po_date: '2026-12-01', on_hold: false, project_id: 5 }],
    production_order_items: [{ id: `wl${n}`, company_id, production_order_id: `w${n}`, so_item_id: `l${n}`, item_code: 'BED', qty: 1, line_no: 1, so: { so: { debtor_name: 'Ms Tan' } } }],
  };
};
const world = (): Record<string, Row[]> => {
  const [one, two] = [ofCompany(1), ofCompany(2)];
  return {
    ...Object.fromEntries(Object.keys(one).map((table) => [table, [...one[table], ...two[table]]])),
    projects: [{ id: 5, code: 'P5', name: 'Baron', state: null }],
    staff: [{ id: 'st1', name: 'Ann' }],
    warehouses: [{ id: 'W1', code: 'KL', name: 'KL' }],
  };
};

/** Asks for a list whose counts stay unanswered until the page's lines are asked for. */
async function ask(router: unknown, linesTable: string, opts: { permissions?: string[]; failing?: 'page' | 'counts' | 'lines' } = {}) {
  const base = fakeSb(world(), {}, [], [], null, { 'delivery_order_items.so_item_id': 'mfg_sales_order_items.id', 'purchase_order_items.so_item_id': 'mfg_sales_order_items.id' });
  let linesAsked: () => void = () => undefined;
  const linesSent = new Promise<'lines'>((resolve) => { linesAsked = () => { resolve('lines'); }; });
  const released: string[] = [];
  const sent: string[] = [];
  const from = (table: string) => {
    const b = base.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const { select, not, then } = b;
    let kind = 'page';
    // The fake does not add up `sum()` and `count()`; the lists then read the rows themselves.
    let isAggregate = false;
    b.select = (cols, more) => {
      isAggregate = /\.(sum|count)\(/.test(String(cols));
      const isCount = isAggregate || Boolean((more as { head?: boolean } | undefined)?.head) || String(cols).startsWith('status, ');
      kind = isCount ? 'counts' : table === linesTable ? 'lines' : sent.some((k) => k === 'page') ? 'other' : 'page';
      select(cols, more);
      return b;
    };
    b.not = (col, op, val) => {
      if (op !== 'in') return not(col, op, val);
      for (const v of (val as string).replace(/[()"]/g, '').split(',')) b.neq(col, v);
      return b;
    };
    b.then = async (ok) => {
      sent.push(kind);
      if (kind === 'lines') linesAsked();
      if (kind === 'counts') released.push(await Promise.race([linesSent, new Promise<string>((r) => { setTimeout(() => { r('gave up'); }, 400); })]));
      const answer = kind === opts.failing || isAggregate ? { data: null, count: null, error: { message: `${kind} down` } } : await new Promise((r) => { then(r); });
      return (ok as (answer: unknown) => unknown)(answer);
    };
    return b;
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = c.set as (k: string, v: unknown) => void;
    set('supabase', { ...base, from, schema: () => ({ from }) });
    set('companyId', 1);
    set('houzsUser', { id: 5, permissions_set: new Set(opts.permissions ?? ['*']) });
    await next();
  });
  app.route('/', router as Hono);
  const res = await app.request('/?page=0&pageSize=50', {}, { DB: {} });
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, sent, released };
}

const LISTS = [
  { name: 'delivery orders', router: deliveryOrdersMfg, lines: 'delivery_order_items', key: 'deliveryOrders', row: { do_number: 'DO-1', ac_doc_no: 'DO-1', ac_agent: 'Ann', source_sos: ['SO-1'] }, line: { so_doc_no: 'SO-1', po_nos: ['PO-1'], qty: 1 } },
  { name: 'goods receipts', router: grns, lines: 'grn_items', key: 'grns', row: { grn_number: 'GRN-1', has_children: true, downstream: [{ docNumber: 'PI-1', docType: 'PI', qty: 1 }] }, line: { po_no: 'PO-1', so_doc_no: 'SO-1', invoice_nos: 'PI-1' } },
  { name: 'production orders', router: productionOrders, lines: 'production_order_items', key: 'purchaseOrders', row: { po_number: 'PRO-1', project_label: 'P5 · Baron', customer_name: 'Ms Tan' }, line: { so_doc_no: 'SO-1', qty: 1 } },
  { name: 'sales orders', router: mfgSalesOrders, lines: 'mfg_sales_order_items', key: 'salesOrders', row: { doc_no: 'SO-1' }, line: { item_code: 'BED', qty: 2 } },
];

test.each(LISTS)('the $name list sends its page first, and the lines do not wait for the counts', async ({ router, lines, key, row, line }) => {
  const { status, body, sent, released } = await ask(router, lines);
  expect(status).toBe(200);
  const rows = body[key] as Row[];
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ ...row, lines: [line] });
  expect(body.statusCounts).toMatchObject({ all: 1 });
  expect(sent[0]).toBe('page');
  expect(released.length).toBeGreaterThan(0);
  expect(released).not.toContain('gave up');
});

test.each(LISTS)('the $name list still says which read failed', async ({ router, lines }) => {
  expect(await ask(router, lines, { failing: 'page' })).toMatchObject({ status: 500, body: { error: 'load_failed', reason: 'page down' } });
  expect(await ask(router, lines, { failing: 'counts' })).toMatchObject({ status: 500, body: { error: 'status_counts_failed' } });
});

test('a caller who may not see cost gets the delivery lines without it', async () => {
  const { body } = await ask(deliveryOrdersMfg, 'delivery_order_items', { permissions: ['scm.so.view_all'] });
  const [row] = body.deliveryOrders as Row[];
  expect(row).toMatchObject({ do_number: 'DO-1', local_total_sen: 900, lines: [{ item_code: 'BED' }] });
  expect(row).not.toHaveProperty('total_cost_sen');
});
