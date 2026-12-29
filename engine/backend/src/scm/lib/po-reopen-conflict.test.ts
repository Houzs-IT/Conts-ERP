import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from './fake-postgrest';
import { findPoReopenConflict, poReopenConflictBody } from './po-reopen-conflict';

const line = (id: string, po: { id: string; status: string }, qty: number, soItemId: string | null = 'so-line'): Row =>
  ({ id, company_id: 1, purchase_order_id: po.id, so_item_id: soItemId, qty, po: { po_number: po.id.toUpperCase(), status: po.status } });
const mine = { id: 'po-1', status: 'CANCELLED' };
const other = (status = 'SUBMITTED') => ({ id: 'po-2', status });

const world = (lines: Row[], slices: Row[] = [], missing = {}) => fakeSb({
  purchase_order_items: lines,
  purchase_order_item_allocations: slices.map((s, i) => ({ id: `s${i}`, company_id: 1, ...s })),
  mfg_sales_order_items: [{ id: 'so-line', company_id: 1, doc_no: 'SO-1', item_code: 'TABLE', qty: 4 }],
}, missing);
const check = (sb: ReturnType<typeof world>) => findPoReopenConflict(sb, 1, 'po-1');

describe('reopening a cancelled PO whose Sales Order line was bought elsewhere', () => {
  test('refused, naming the line and the other PO', async () => {
    const hit = await check(world([line('a', mine, 4), line('b', other(), 4)]));
    expect(hit).toEqual({ soDocNo: 'SO-1', itemCode: 'TABLE', otherPoNumber: 'PO-2' });
    expect(poReopenConflictBody(hit!).message).toContain('SO-1 TABLE is already bought on PO-2');
  });

  test('two POs that together stay within the line are fine', async () => {
    expect(await check(world([line('a', mine, 2), line('b', other(), 2)]))).toBeNull();
    expect(await check(world([line('a', mine, 3), line('b', other(), 2)]))).not.toBeNull();
  });

  test.each(['CANCELLED', 'DRAFT'])('a %s PO buys nothing', async (status) => {
    expect(await check(world([line('a', mine, 4), line('b', other(status), 4)]))).toBeNull();
  });

  test('a split PO line counts by its slices, on either side', async () => {
    const slice = (item: string, qty: number, so: string | null = 'so-line') => ({ purchase_order_item_id: item, so_item_id: so, qty });
    expect(await check(world([line('a', mine, 9, null), line('b', other(), 4)], [slice('a', 1)]))).not.toBeNull();
    expect(await check(world([line('a', mine, 4), line('b', other(), 9, null)], [slice('b', 1), slice('b', 8, null)]))).not.toBeNull();
    expect(await check(world([line('a', mine, 2), line('b', other(), 9)], [slice('b', 2), slice('b', 7, null)]))).toBeNull();
  });

  test('a failed read stops the reopen', async () => {
    await expect(check(world([line('a', mine, 4)], [], { purchase_order_item_allocations: ['qty'] }))).rejects.toThrow(/purchase_order_item_allocations/);
  });
});
