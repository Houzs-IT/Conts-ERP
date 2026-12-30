import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));

import { mfgPurchaseOrders } from './mfg-purchase-orders';

const PO = '11111111-1111-4111-8111-111111111111';
const PO_CO2 = '22222222-2222-4222-8222-222222222222';
const GRN = '33333333-3333-4333-8333-333333333333';

const po = (id: string, company_id: number): Row => ({
  id, company_id, po_number: `PO-${company_id}`, status: 'SUBMITTED', supplier_id: 's1', po_date: '2026-12-01', created_at: '2026-12-01T00:00:00Z', on_hold: false, total_sen: 500,
});
const world = (): Record<string, Row[]> => ({
  purchase_orders: [po(PO, 1), po(PO_CO2, 2)],
  purchase_order_items: [{
    id: 'i1', company_id: 1, purchase_order_id: PO, so_item_id: 'l1', item_code: 'BED', item_group: 'bedframe', description: 'Bed', qty: 1, line_no: 1, warehouse_id: 'W1',
    created_at: '2026-12-01T00:00:00Z', variants: { fabricCode: 'BF-01' },
  }],
  mfg_sales_order_items: [{ id: 'l1', company_id: 1, doc_no: 'SO-1', item_code: 'BED', item_group: 'bedframe', description: 'Bed', variants: { fabricCode: 'BF-01' }, warehouse_id: 'W1' }],
  mfg_sales_orders: [{ doc_no: 'SO-1', company_id: 1, sales_location: null, customer_state: null, project_id: 5 }],
  projects: [{ id: 5, company_id: 1, code: 'P5', name: 'Baron' }],
  so_amendments: [{ id: 'a1', company_id: 1, so_doc_no: 'SO-1', status: 'REQUESTED', amendment_no: 'AM-1', created_at: '2026-12-05T00:00:00Z' }],
  fabric_trackings: [{ company_id: 1, fabric_code: 'BF-01', supplier_code: 'PC151-01' }],
  grns: [{ id: GRN, company_id: 1, purchase_order_id: PO, grn_number: 'GRN-1', status: 'POSTED' }],
  grn_items: [{ id: 'g1', grn_id: GRN, purchase_order_item_id: 'i1', qty_accepted: 1, returned_qty: 0 }],
  warehouses: [{ id: 'W1', company_id: 1, code: 'KL', name: 'KL', is_active: true }],
});

type Sent = { table: string; head: boolean; answered: boolean };

async function ask(path: string) {
  const sent: Sent[] = [];
  /** What had been answered when each read was sent. */
  const answeredBefore = new Map<Sent, Sent[]>();
  const base = fakeSb(world());
  const from = (table: string) => {
    const b = base.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const read: Sent = { table, head: false, answered: false };
    const select = b.select;
    b.select = (cols: unknown, opts: unknown) => { read.head = Boolean((opts as { head?: boolean } | undefined)?.head); return select(cols, opts); };
    const send = async <T>(run: () => T | PromiseLike<T>): Promise<T> => {
      sent.push(read);
      answeredBefore.set(read, sent.filter((r) => r.answered));
      await new Promise((r) => setTimeout(r, 1));
      const answer = await run();
      read.answered = true;
      return answer;
    };
    const { maybeSingle, not, then } = b;
    b.not = (col, op, val) => {
      if (op !== 'in') return not(col, op, val);
      for (const v of (val as string).replace(/[()"]/g, '').split(',')) b.neq(col, v);
      return b;
    };
    b.maybeSingle = () => send(() => maybeSingle());
    b.then = async (ok) => (ok as (answer: unknown) => unknown)(await send(() => new Promise((r) => { then(r); })));
    return b;
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = c.set as (k: string, v: unknown) => void;
    set('supabase', { ...base, from, schema: () => ({ from }) });
    set('companyId', 1);
    set('houzsUser', { id: 5, permissions_set: new Set(['*']) });
    await next();
  });
  app.route('/', mfgPurchaseOrders as unknown as Hono);
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, sent, answeredBefore };
}

test('the list asks for its page before the counts, and the receipts and lines do not wait for the counts', async () => {
  const { body, sent, answeredBefore } = await ask('/?page=0&pageSize=50');
  expect((body.purchaseOrders as Row[]).map((r) => [r.id, r.has_children, (r.lines as Row[]).length])).toEqual([[PO, true, 1]]);
  expect(body.statusCounts).toMatchObject({ all: 1, open: 1, cancelled: 0 });
  expect(sent[0]).toMatchObject({ table: 'purchase_orders', head: false });
  const lines = sent.find((r) => r.table === 'purchase_order_items')!;
  expect(sent.indexOf(lines)).toBeGreaterThan(0);
  expect(answeredBefore.get(lines)).toContain(sent[0]);
});

test('the detail stamps the amendment, the lock and the fabric code, and the fabric code is no drift', async () => {
  const { body, sent, answeredBefore } = await ask(`/${PO}`);
  expect(body.purchaseOrder).toMatchObject({ id: PO, has_children: true, has_open_amendment: true, open_amendment: { id: 'a1', status: 'REQUESTED', amendment_no: 'AM-1' } });
  const [item] = body.items as Row[];
  expect(item).toMatchObject({ so_doc_no: 'SO-1', so_project: 'Baron', so_drift: null, variants: { fabricCode: 'BF-01', fabricSupplierCode: 'PC151-01' }, receipts: [{ grnNumber: 'GRN-1', qty: 1, status: 'POSTED' }] });
  // Read beside what the order numbers lead to, not after it.
  const amendment = sent.find((r) => r.table === 'so_amendments')!;
  expect(answeredBefore.get(amendment)!.map((r) => r.table)).not.toContain('projects');
  expect(answeredBefore.get(sent.find((r) => r.table === 'fabric_trackings')!)!.map((r) => r.table)).not.toContain('mfg_sales_order_items');
});

test("another company's order is not found, by id or by number", async () => {
  expect((await ask(`/${PO_CO2}`)).status).toBe(404);
  expect((await ask('/PO-2')).status).toBe(404);
});
