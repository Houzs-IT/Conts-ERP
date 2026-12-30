// Editing the lines of a delivery order that has already shipped (ported from Houzs #5597, #5598, #6787).
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import { splitReturnByBatch } from '../lib/do-resync-return';
import { shippedDoSpecRefusal } from '../lib/do-spec-lock-check';
import type { Env, Variables } from '../env';

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
const { deductInventoryForDo, deliveryOrdersMfg, resyncInventoryForDo } = await import('./delivery-orders-mfg');

const line = (id: string, code: string, extra: Row = {}): Row => ({
  id, delivery_order_id: 'do-1', company_id: 1, so_item_id: `so-${id}`, item_code: code, description: code, qty: 1, item_group: 'chair',
  variants: null, committed_po_batch_no: null, line_total_sen: 0, unit_price_sen: 100, discount_sen: 0, unit_cost_sen: 0, ...extra,
});
const out = (code: string, batch: string | null, qty = 1, seq: number | null = null): Row => ({
  id: `m-${code}-${batch}-${seq}`, company_id: 1, movement_type: 'OUT', warehouse_id: 'w1', item_code: code, variant_key: '', batch_no: batch, qty,
  unit_cost_sen: 1000, total_cost_sen: 1000 * qty, product_name: code, source_doc_type: 'DO', source_doc_id: 'do-1', source_doc_no: 'DO-1', correction_seq: seq,
});

function world(lines: Row[], movements: Row[], fail: Record<string, string[]> = {}, status = 'LOADED') {
  const sb = fakeSb({
    delivery_orders: [{ id: 'do-1', do_number: 'DO-1', status, warehouse_id: 'w1', is_dropship: false, company_id: 1, migrated_no_stock: false, so_doc_no: null }],
    delivery_order_items: lines,
    mfg_sales_order_items: lines.map((l) => ({ id: l.so_item_id, company_id: 1, warehouse_id: 'w1', allocated_batch_no: null })),
    mfg_products: [{ code: 'CHAIR-1', category: 'CHAIR', company_id: 1 }, { code: 'CHAIR-2', category: 'CHAIR', company_id: 1 }],
    warehouses: [{ id: 'w1', code: 'KL', name: 'KL', company_id: 1, is_default: true }],
    inventory_movements: movements, delivery_return_items: [], sales_invoice_items: [], entity_audit_log: [],
  }, fail);
  sb.rpcHandlers.fn_return_do_units_at_cost = () => null;
  const start = movements.length;
  return {
    sb,
    returns: () => sb.rpcCalls.filter((r) => r.fn === 'fn_return_do_units_at_cost').map(({ args }) => [args.p_item_code, args.p_batch_no, args.p_qty, args.p_correction_seq]),
    written: () => sb.tables.inventory_movements!.slice(start),
    recountFailed: () => sb.tables.entity_audit_log!.filter((r) => r.action === 'RECOUNT_FAILED').length,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('goods come back to the batch they left from', () => {
  test('the last PO-bound line is deleted: its goods go back under that PO', async () => {
    const w = world([line('b', 'CHAIR-2')], [out('CHAIR-1', 'PO-1'), out('CHAIR-2', null)]);
    await resyncInventoryForDo(w.sb, 'do-1', 'u1');
    expect(w.returns()).toEqual([['CHAIR-1', 'PO-1', 1, 1]]);
    expect(w.written()).toEqual([]);
  });

  test('two batches of one item, every line deleted: each goes back under its own number', async () => {
    const w = world([], [out('CHAIR-1', 'PO-1', 2), out('CHAIR-1', 'PO-2', 1, 1)]);
    await resyncInventoryForDo(w.sb, 'do-1', 'u1');
    expect(w.returns()).toEqual([['CHAIR-1', 'PO-1', 2, 2], ['CHAIR-1', 'PO-2', 1, 3]]);
  });

  test('a line that no longer names its batch but did not change moves nothing', async () => {
    const w = world([line('b', 'CHAIR-1')], [out('CHAIR-1', 'PO-1')]);
    await resyncInventoryForDo(w.sb, 'do-1', 'u1');
    expect(w.returns()).toEqual([]);
    expect(w.written()).toEqual([]);
  });

  test('a return the database refuses opens no lot without an origin, and leaves a trail', async () => {
    const w = world([], [out('CHAIR-1', 'PO-1')]);
    w.sb.rpcHandlers.fn_return_do_units_at_cost = () => { throw new Error('refused'); };
    await resyncInventoryForDo(w.sb, 'do-1', 'u1');
    expect(w.written()).toEqual([]);
    expect(w.recountFailed()).toBe(1);
  });

  test('the unit a line was raised by stays with that line when another is lowered', () => {
    const moves = [
      { movement_type: 'OUT', batch_no: 'PO-1', qty: 2, correction_seq: null, notes: null },
      { movement_type: 'OUT', batch_no: null, qty: 1, correction_seq: 1, notes: 'Resync: line qty increased / line added (shipped DO). [DO line b]' },
    ];
    expect(splitReturnByBatch(moves, [{ id: 'b', qty: 2 }], 1, 'a')).toEqual([{ batch_no: 'PO-1', qty: 1 }]);
  });
});

describe('a read that failed is not an empty delivery order', () => {
  test('shipping: the lines could not be read, nothing leaves and it says so', async () => {
    const w = world([line('a', 'CHAIR-1')], [], { delivery_order_items: ['rack_id'] });
    const errors = await deductInventoryForDo(w.sb, 'do-1', 'u1');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('no stock was taken out');
    expect(w.written()).toEqual([]);
  });

  test.each([['the lines', 'delivery_order_items', 'committed_po_batch_no'], ['the movements', 'inventory_movements', 'batch_no']])('editing: %s could not be read, nothing moves', async (_what, table, column) => {
    const w = world([line('a', 'CHAIR-1')], [out('CHAIR-1', null)], { [table]: [column] });
    await resyncInventoryForDo(w.sb, 'do-1', 'u1');
    expect(w.returns()).toEqual([]);
    expect(w.written()).toEqual([]);
    expect(w.recountFailed()).toBe(1);
  });
});

describe('a shipped line keeps its product and spec', () => {
  const bed = { fabricCode: 'BF-01', gap: '12', divanHeight: '8', legHeight: '4' };
  const patch = async (status: string, body: Row) => {
    const w = world([line('a', 'CHAIR-1')], [out('CHAIR-1', null)], {}, status);
    const app = new Hono<{ Bindings: Env; Variables: Variables }>();
    app.use('*', async (c, next) => {
      c.set('supabase', w.sb as unknown as Variables['supabase']);
      c.set('companyId', 1);
      c.set('user', { id: 'u1' } as unknown as User);
      c.set('houzsUser', { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
      await next();
    });
    app.route('/', deliveryOrdersMfg);
    const res = await app.request('/do-1/items/a', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Env);
    return { status: res.status, body: (await res.json()) as { error?: string }, line: w.sb.tables.delivery_order_items![0] };
  };

  test('changing the product of a shipped line is refused and saves nothing', async () => {
    const r = await patch('LOADED', { itemCode: 'CHAIR-2' });
    expect(r).toMatchObject({ status: 409, body: { error: 'spec_locked_after_ship' }, line: { item_code: 'CHAIR-1' } });
  });

  test('a draft still takes a new product', async () => {
    const r = await patch('DRAFT', { itemCode: 'CHAIR-2' });
    expect(r).toMatchObject({ status: 200, line: { item_code: 'CHAIR-2' } });
  });

  test('re-sending the same spec, or a quantity, passes; a Total Height nobody typed does not', () => {
    const prev = { item_code: 'BED-1', item_group: 'bedframe', variants: bed };
    expect(shippedDoSpecRefusal('LOADED', prev, { itemCode: 'BED-1', itemGroup: 'bedframe', variants: { ...bed }, qty: 2 })).toBeNull();
    expect(shippedDoSpecRefusal('LOADED', prev, { qty: 2 })).toBeNull();
    expect(shippedDoSpecRefusal('LOADED', prev, { variants: { ...bed, totalHeight: '24' } })?.error).toBe('spec_locked_after_ship');
    expect(shippedDoSpecRefusal('DRAFT', prev, { variants: { ...bed, totalHeight: '24' } })).toBeNull();
  });
});
