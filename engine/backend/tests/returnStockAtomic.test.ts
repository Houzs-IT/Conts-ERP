// A return used to read as received, returned or cancelled while its goods had not moved. It is saved with its stock now, or not at all.
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { StockTx } from '../src/scm/lib/stock-post-tx';

type Sb = { tables: Record<string, Array<Record<string, unknown>> | undefined>; from: (table: string) => unknown };
let store: Sb;

/* Like the database: a unit of work that does not end well leaves every table as it was. */
vi.mock('../src/scm/lib/stock-post-tx', async (orig) => ({
  ...(await orig<object>()),
  stockTxFor: (): StockTx => async (work) => {
    const before = structuredClone(store.tables);
    const out = await work(store as unknown as Parameters<Parameters<StockTx>[0]>[0]);
    if (!out.ok) for (const [k, rows] of Object.entries(before)) store.tables[k]!.splice(0, Infinity, ...(rows ?? []));
    return out;
  },
}));

import { convertDoLinesToReturn, patchDeliveryReturnStatusHandler } from '../src/scm/routes/delivery-returns';
import { cancelPurchaseReturnHandler, createPurchaseReturnFromGrnHandler } from '../src/scm/routes/purchase-returns';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

const CHAIR = { company_id: 1, warehouse_id: 'w1', item_code: 'CHAIR-1', variant_key: '', batch_no: null, product_name: 'Chair' };
const world = () => fakeSb({
  delivery_returns: [{ id: 'dr-1', return_number: 'DR-1', company_id: 1, status: 'RECEIVED', warehouse_id: 'w1', delivery_order_id: 'do-1' }],
  delivery_return_items: [{ id: 'ri-1', delivery_return_id: 'dr-1', company_id: 1, do_item_id: 'dl-1', item_code: 'CHAIR-1', description: 'Chair', qty_returned: 2, item_group: 'chair', variants: null, unit_cost_sen: 5000 }],
  delivery_order_items: [{ id: 'dl-1', so_item_id: null, delivery_order_id: 'do-1', company_id: 1, item_code: 'CHAIR-1', description: 'Chair', qty: 5, item_group: 'chair', variants: null, unit_cost_sen: 5000, unit_price_sen: 9000 }],
  delivery_orders: [{ id: 'do-1', do_number: 'DO-1', status: 'DELIVERED', warehouse_id: 'w1', so_doc_no: null, company_id: 1, debtor_code: 'C1', debtor_name: 'Tan', migrated_no_stock: false }],
  mfg_sales_order_items: [],
  mfg_products: [{ id: 'p1', code: 'CHAIR-1', name: 'Chair', category: 'CHAIR', company_id: 1 }],
  warehouses: [{ id: 'w1', code: 'BLK', name: 'BLK', company_id: 1, is_default: true }],
  purchase_returns: [{ id: 'pr-1', return_number: 'PRT-1', company_id: 1, status: 'POSTED', grn_id: 'g-1' }],
  purchase_return_items: [{ id: 'pi-1', purchase_return_id: 'pr-1', company_id: 1, grn_item_id: 'gl-1', item_code: 'CHAIR-1', material_name: 'Chair', qty_returned: 1, item_group: 'chair', variants: null }],
  grns: [{ id: 'g-1', grn_number: 'GRN-1', status: 'POSTED', company_id: 1, warehouse_id: 'w1', supplier_id: 's1', purchase_order_id: null }],
  grn_items: [{ id: 'gl-1', grn_id: 'g-1', company_id: 1, item_code: 'CHAIR-1', material_name: 'Chair', material_kind: 'mfg_product', qty_received: 6, qty_accepted: 4, qty_rejected: 2, returned_qty: 1, unit_price_sen: 5000, purchase_order_item_id: null, item_group: 'chair', variants: null, uom: 'UNIT' }],
  inventory_movements: [
    { ...CHAIR, id: 'm-1', movement_type: 'IN', qty: 2, source_doc_type: 'DR', source_doc_id: 'dr-1', source_doc_no: 'DR-1' },
    { ...CHAIR, id: 'm-2', movement_type: 'OUT', qty: 1, unit_cost_sen: 5000, source_doc_type: 'PURCHASE_RETURN', source_doc_id: 'pr-1', source_doc_no: 'PRT-1' },
  ],
  inventory_lots: [{ ...CHAIR, id: 'l-1', qty_remaining: 9 }],
  entity_audit_log: [],
});

/** The stock ledger refuses every new row, or reads of one table fail. */
function broken(sb: ReturnType<typeof fakeSb>, on: 'insert' | 'select', table = 'inventory_movements') {
  const real = sb.from.bind(sb);
  const refuse = () => {
    const answer = { data: null, count: null, error: { message: `${table} refused` } };
    const chain: object = new Proxy({}, { get: (_t, k) => (k === 'then' ? (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) : () => chain) });
    return chain;
  };
  return Object.assign(sb, { from: (t: string) => {
    const q = real(t);
    return t === table ? new Proxy(q as object, { get: (o, k) => (k === on ? refuse : Reflect.get(o, k)) }) : q;
  } });
}

function send(sb: ReturnType<typeof fakeSb>, method: string, path: string, body: unknown) {
  store = sb as unknown as Sb;
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb);
    c.set('companyId', 1);
    c.set('user', { id: 'u1' });
    c.set('houzsUser', { id: 9, name: 'Tester', permissions_set: new Set(['*']) });
    await next();
  });
  const on = (h: unknown) => h as Parameters<typeof app.post>[1];
  app.patch('/dr/:id/status', on(patchDeliveryReturnStatusHandler));
  app.post('/dr/from-do', on(convertDoLinesToReturn));
  app.patch('/pr/:id/cancel', on(cancelPurchaseReturnHandler));
  app.post('/pr/from-grn', on(createPurchaseReturnFromGrnHandler));
  return app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

const cancelDr = (sb: ReturnType<typeof fakeSb>) => send(sb, 'PATCH', '/dr/dr-1/status', { status: 'CANCELLED' });
const newDr = (sb: ReturnType<typeof fakeSb>) => send(sb, 'POST', '/dr/from-do', { picks: [{ doItemId: 'dl-1', qty: 1 }] });
const cancelPr = (sb: ReturnType<typeof fakeSb>) => send(sb, 'PATCH', '/pr/pr-1/cancel', {});
const newPr = (sb: ReturnType<typeof fakeSb>) => send(sb, 'POST', '/pr/from-grn', { grnId: 'g-1', confirmShortStock: true });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('a customer return', () => {
  test('cancelled: the goods leave stock again', async () => {
    const sb = world();
    expect((await cancelDr(sb)).status).toBe(200);
    expect(sb.tables.delivery_returns![0]!.status).toBe('CANCELLED');
    expect(sb.tables.inventory_movements!.at(-1)).toMatchObject({ movement_type: 'ADJUSTMENT', qty: -2, source_doc_id: 'dr-1' });
  });

  test.each(['insert', 'select'] as const)('cancelled while the stock ledger fails on %s: refused, still received', async (on) => {
    const sb = broken(world(), on);
    const res = await cancelDr(sb);
    expect(res.status).toBe(503);
    expect(sb.tables.delivery_returns![0]!.status).toBe('RECEIVED');
    expect(sb.tables.inventory_movements).toHaveLength(2);
  });

  test('raised: the goods come back into stock', async () => {
    const sb = world();
    const res = await newDr(sb);
    expect([res.status, await res.text()]).toEqual([201, expect.any(String)]);
    expect(sb.tables.delivery_returns).toHaveLength(2);
    expect(sb.tables.inventory_movements!.at(-1)).toMatchObject({ movement_type: 'IN', qty: 1, source_doc_type: 'DR' });
  });

  test('raised while its stock is refused: no return is left behind', async () => {
    const sb = broken(world(), 'insert');
    const res = await newDr(sb);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('was not saved');
    expect(sb.tables.delivery_returns).toHaveLength(1);
    expect(sb.tables.delivery_return_items).toHaveLength(1);
  });

  test('raised while the ledger cannot be read: kept, because its stock may have moved', async () => {
    const sb = broken(world(), 'select');
    const res = await newDr(sb);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('check its stock');
    expect(sb.tables.delivery_returns).toHaveLength(2);
  });
});

describe('a supplier return', () => {
  test('cancelled: the goods come back and the receipt line is free again', async () => {
    const sb = world();
    expect((await cancelPr(sb)).status).toBe(200);
    expect(sb.tables.purchase_returns![0]!.status).toBe('CANCELLED');
    expect(sb.tables.inventory_movements!.at(-1)).toMatchObject({ movement_type: 'IN', qty: 1, unit_cost_sen: 5000, source_doc_id: 'pr-1' });
    expect(sb.tables.grn_items![0]!.returned_qty).toBe(0);
  });

  test('cancelled while its stock is refused: refused, still returned', async () => {
    const sb = broken(world(), 'insert');
    expect((await cancelPr(sb)).status).toBe(503);
    expect(sb.tables.purchase_returns![0]!.status).toBe('POSTED');
    expect(sb.tables.grn_items![0]!.returned_qty).toBe(1);
  });

  test('raised while its stock is refused: no return is left and the receipt line is untouched', async () => {
    const sb = broken(world(), 'insert');
    const res = await newPr(sb);
    expect([res.status, await res.text()]).toEqual([503, expect.stringContaining('was not saved')]);
    expect(sb.tables.purchase_returns).toHaveLength(1);
    expect(sb.tables.grn_items![0]!.returned_qty).toBe(1);
  });

  test('raised: the goods leave and the receipt line counts them', async () => {
    const sb = world();
    const res = await newPr(sb);
    expect([res.status, await res.text()]).toEqual([201, expect.any(String)]);
    expect(sb.tables.inventory_movements!.at(-1)).toMatchObject({ movement_type: 'OUT', source_doc_type: 'PURCHASE_RETURN' });
    expect(Number(sb.tables.grn_items![0]!.returned_qty)).toBeGreaterThan(1);
  });
});
