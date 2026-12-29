// A read that failed is not a read that found nothing: read as "no batch", it shipped the oldest lot (another colour, another
// order's goods) and put returned goods back outside their batch. Nothing moves now, and the caller is told.
import { describe, expect, test, vi } from 'vitest';
import { deductInventoryForDo, resyncInventoryForDo } from '../src/scm/routes/delivery-orders-mfg';
import { increaseInventoryForReturn } from '../src/scm/routes/delivery-returns';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

const world = (batchReadFails: boolean, movements: Array<Record<string, unknown>> = []) => fakeSb({
  delivery_orders: [{ id: 'do-1', do_number: 'DO-1', status: 'LOADED', warehouse_id: 'w1', is_dropship: false, company_id: 1, migrated_no_stock: false }],
  delivery_order_items: [{ id: 'di-1', delivery_order_id: 'do-1', so_item_id: 'soi-1', item_code: 'SKU-1', description: 'Chair', qty: 2, item_group: 'chair', variants: null, rack_id: null, committed_po_batch_no: null }],
  mfg_sales_order_items: [{ id: 'soi-1', company_id: 1, allocated_batch_no: 'PO-7', warehouse_id: 'w1', item_code: 'SKU-1' }],
  delivery_returns: [{ id: 'dr-1', return_number: 'DR-1', warehouse_id: 'w1', company_id: 1, delivery_order_id: 'do-1', status: 'RECEIVED' }],
  delivery_return_items: [{ id: 'ri-1', delivery_return_id: 'dr-1', do_item_id: 'di-1', item_code: 'SKU-1', description: 'Chair', qty_returned: 2, item_group: 'chair', variants: null, unit_cost_sen: 100 }],
  warehouses: [{ id: 'w1', code: 'KL', name: 'KL', company_id: 1, is_default: true }],
  inventory_movements: movements,
  entity_audit_log: [],
}, batchReadFails ? { mfg_sales_order_items: ['allocated_batch_no'] } : {});

const quiet = async <T>(work: () => Promise<T>): Promise<T> => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try { return await work(); } finally { err.mockRestore(); }
};

describe('the allocated batch could not be read', () => {
  test('a delivery takes nothing out and reports it', async () => {
    const sb = world(true);
    const errors = await quiet(() => deductInventoryForDo(sb, 'do-1', 'u1'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('no stock was taken out');
    expect(sb.tables.inventory_movements).toEqual([]);
  });

  test('a line edit on a shipped delivery moves nothing and leaves RECOUNT_FAILED on the trail', async () => {
    const shipped = { id: 'm1', company_id: 1, source_doc_type: 'DO', source_doc_id: 'do-1', movement_type: 'OUT', warehouse_id: 'w1', item_code: 'SKU-1', variant_key: '', batch_no: 'PO-7', qty: 1, total_cost_sen: 0 };
    const sb = world(true, [shipped]);
    await quiet(() => resyncInventoryForDo(sb, 'do-1', 'u1'));
    expect(sb.tables.inventory_movements).toHaveLength(1);
    expect(sb.tables.entity_audit_log!.some((r) => r.action === 'RECOUNT_FAILED')).toBe(true);
  });

  test('a return puts nothing back and reports it', async () => {
    const sb = world(true);
    const errors = await quiet(() => increaseInventoryForReturn(sb, 'dr-1', 'u1'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('no stock was put back');
    expect(sb.tables.inventory_movements).toEqual([]);
  });

  test('control: with the read working both use the batch', async () => {
    const out = world(false);
    expect(await quiet(() => deductInventoryForDo(out, 'do-1', 'u1'))).toEqual([]);
    expect(out.tables.inventory_movements).toMatchObject([{ movement_type: 'OUT', batch_no: 'PO-7' }]);
    const back = world(false);
    expect(await quiet(() => increaseInventoryForReturn(back, 'dr-1', 'u1'))).toEqual([]);
    expect(back.tables.inventory_movements).toMatchObject([{ movement_type: 'IN', batch_no: 'PO-7' }]);
  });
});
