// Cancelling a delivery return after the returned goods were resold, or a stock transfer after the destination shipped them,
// wrote a reversing OUT that goes negative: phantom negative stock and an uncosted OUT. The cancel is now refused.
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from './fake-postgrest';
import { netInBuckets, reverseWouldGoNegative, shortBuckets } from './stock-reverse-guard';

const CO = 2;
const OTHER = 1;

const mv = (o: Partial<Row>): Row => ({
  company_id: CO, variant_key: '', batch_no: null, product_name: 'Sofa', created_at: '2026-11-01T00:00:00Z', ...o,
});
const lot = (o: Partial<Row>): Row => ({ company_id: CO, variant_key: '', batch_no: null, received_at: '2026-11-01T00:00:00Z', ...o });

describe('what a cancel would take back, and whether it is still there', () => {
  test('nets the document per bucket: only what it put in and still holds', () => {
    const needs = netInBuckets([
      { movement_type: 'OUT', warehouse_id: 'w-src', item_code: 'SOFA', variant_key: '', qty: 3 },
      { movement_type: 'IN', warehouse_id: 'w-dst', item_code: 'SOFA', variant_key: '', batch_no: 'B1', qty: 3, created_at: '2026-11-02' },
      { movement_type: 'ADJUSTMENT', warehouse_id: 'w-dst', item_code: 'BED', variant_key: '', qty: 2 },
      { movement_type: 'ADJUSTMENT', warehouse_id: 'w-dst', item_code: 'BED', variant_key: '', qty: -2 },
    ]);
    expect(needs).toEqual([{ warehouse_id: 'w-dst', item_code: 'SOFA', variant_key: '', batch_no: 'B1', need: 3, since: '2026-11-02' }]);
  });

  test('a batched need is checked against its own batch, and every bucket in total', () => {
    const need = { warehouse_id: 'w', item_code: 'SOFA', variant_key: '', batch_no: 'B1', need: 2, since: null };
    expect(shortBuckets([need], [{ warehouse_id: 'w', item_code: 'SOFA', variant_key: '', batch_no: 'B1', qty_remaining: 2 }])).toEqual([]);
    expect(shortBuckets([need], [{ warehouse_id: 'w', item_code: 'SOFA', variant_key: '', batch_no: 'B2', qty_remaining: 5 }])[0]).toMatchObject({ batch_no: 'B1', have: 0 });
    const plain = { ...need, batch_no: null };
    expect(shortBuckets([plain], [{ warehouse_id: 'w', item_code: 'SOFA', variant_key: '', batch_no: 'B2', qty_remaining: 5 }])).toEqual([]);
    expect(shortBuckets([plain], [{ warehouse_id: 'w', item_code: 'SOFA', variant_key: '', batch_no: null, qty_remaining: 1 }])[0]).toMatchObject({ need: 2, have: 1 });
  });
});

function transferTables(remainingAtDst: number): Record<string, Row[]> {
  return {
    warehouses: [{ id: 'w-src', code: 'BLK', name: 'BLK WAREHOUSE', company_id: CO }, { id: 'w-dst', code: 'KL', name: 'KL WAREHOUSE', company_id: CO }],
    inventory_movements: [
      mv({ id: 'm1', movement_type: 'OUT', warehouse_id: 'w-src', item_code: 'SOFA', qty: 3, source_doc_type: 'STOCK_TRANSFER', source_doc_id: 'st-1', source_doc_no: '2990-ST-1' }),
      mv({ id: 'm2', movement_type: 'IN', warehouse_id: 'w-dst', item_code: 'SOFA', qty: 3, source_doc_type: 'STOCK_TRANSFER', source_doc_id: 'st-1', source_doc_no: '2990-ST-1' }),
      mv({ id: 'm3', movement_type: 'OUT', warehouse_id: 'w-dst', item_code: 'SOFA', qty: 3 - remainingAtDst, source_doc_type: 'DO', source_doc_id: 'do-1', source_doc_no: '2990-DO-7', created_at: '2026-11-05T00:00:00Z' }),
      mv({ id: 'm9', company_id: OTHER, movement_type: 'OUT', warehouse_id: 'w-dst', item_code: 'SOFA', qty: 1, source_doc_type: 'DO', source_doc_id: 'do-x', source_doc_no: 'HC-DO-9', created_at: '2026-11-06T00:00:00Z' }),
    ],
    inventory_lots: [
      lot({ id: 'l1', warehouse_id: 'w-dst', item_code: 'SOFA', qty_remaining: remainingAtDst }),
      lot({ id: 'l9', company_id: OTHER, warehouse_id: 'w-dst', item_code: 'SOFA', qty_remaining: 50 }),
    ],
  };
}
const transferArgs = { sourceDocTypes: ['STOCK_TRANSFER'], docId: 'st-1', docNo: '2990-ST-1', companyId: CO };

describe('reverseWouldGoNegative', () => {
  test('destination already shipped: 409 naming the warehouse, the document that took them, and what to do', async () => {
    const r = await reverseWouldGoNegative(fakeSb(transferTables(1)), transferArgs);
    expect(r?.status).toBe(409);
    expect(r?.body.error).toBe('goods_already_moved');
    expect(r?.body.message).toContain('These goods have already left KL WAREHOUSE on 2990-DO-7; cancel or return that first, then cancel 2990-ST-1.');
    expect(r?.body.message).toContain('1 of 3 still there');
    /* another company's lots in the same warehouse id never cover this company's reversal, nor name its documents */
    expect(r?.body.message).not.toContain('HC-DO-9');
  });

  test('all still there: no refusal', async () => {
    expect(await reverseWouldGoNegative(fakeSb(transferTables(3)), transferArgs)).toBeNull();
  });

  test('stock on hand unreadable: refuses (503), never guesses', async () => {
    const r = await reverseWouldGoNegative(fakeSb(transferTables(3), { inventory_lots: ['qty_remaining'] }), transferArgs);
    expect(r?.status).toBe(503);
    expect(r?.body.message).toContain('Nothing was cancelled');
  });
});
