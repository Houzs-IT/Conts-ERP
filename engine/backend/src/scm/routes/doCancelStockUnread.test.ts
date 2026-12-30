// Cancelling a delivery order puts its goods back. When what it shipped cannot be read, the cancel says so (Houzs #6143).
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { reverseInventoryForDo } from './delivery-orders-mfg';

const tables = () => ({
  delivery_orders: [{ id: 'd1', do_number: 'DO-1', warehouse_id: 'w', company_id: 1, is_dropship: false }],
  inventory_movements: [{ id: 'm1', company_id: 1, source_doc_type: 'DO', source_doc_id: 'd1', movement_type: 'OUT', warehouse_id: 'w', item_code: 'A', variant_key: '', batch_no: null, qty: 2, total_cost_sen: 200, product_name: 'A' }],
  entity_audit_log: [],
});
const putBack = (sb: ReturnType<typeof fakeSb>) => sb.tables.inventory_movements!.filter((m) => m.source_doc_type === 'ADJUSTMENT');

describe('cancelling a delivery order', () => {
  test('its stock could not be read: nothing is put back and the reason is returned', async () => {
    const sb = fakeSb(tables(), { inventory_movements: ['product_name'] });
    const problems = await reverseInventoryForDo(sb, 'd1', 'u1');
    expect(problems.join(' ')).toMatch(/not put back/);
    expect(putBack(sb)).toEqual([]);
  });

  test('its stock was read: the goods come back', async () => {
    const sb = fakeSb(tables());
    expect(await reverseInventoryForDo(sb, 'd1', 'u1')).toEqual([]);
    expect(putBack(sb).map((m) => [m.item_code, m.qty])).toEqual([['A', 2]]);
  });
});
