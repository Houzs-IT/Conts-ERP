import { describe, expect, test } from 'vitest';
import { buildVariantSummary } from '../shared';
import { poConvertLineRow, type PoConvertLine } from './po-convert-line';

const line: PoConvertLine = {
  itemCode: '8030-L(LHF)',
  itemName: 'SOFA 8030 L LHF',
  qty: 2,
  supplierSku: 'HOK-8030-L',
  unitPriceSen: 123456,
  warehouseId: 'wh-kl',
  deliveryDate: '2026-10-01',
  itemGroup: 'sofa',
  variants: { fabricCode: 'EZ-003' },
  soItemId: 'si-1',
  photoUrls: ['so-items/HC-SO-013503/si-1/build.jpg'],
  remark: 'No armrest stitching',
};

describe('poConvertLineRow', () => {
  test('writes exactly the columns the convert has always written', () => {
    expect(Object.keys(poConvertLineRow('po-1', line, false, line.itemGroup)).sort()).toEqual([
      'delivery_date', 'description2', 'from_mrp', 'item_code', 'item_group',
      'line_total_sen', 'material_kind', 'material_name', 'notes', 'photo_urls',
      'purchase_order_id', 'qty', 'so_item_id', 'supplier_sku', 'unit_price_sen',
      'variants', 'warehouse_id',
    ]);
  });

  test('the PO id is the only thing that differs between the two arms', () => {
    const appended = poConvertLineRow('po-existing', line, false, line.itemGroup);
    const created = poConvertLineRow('po-new', line, false, line.itemGroup);
    expect({ ...appended, purchase_order_id: null }).toEqual({ ...created, purchase_order_id: null });
    expect(appended.purchase_order_id).toBe('po-existing');
    expect(created.purchase_order_id).toBe('po-new');
  });

  test('the money is qty x unit price, in sen', () => {
    expect(poConvertLineRow('po-1', line, false, line.itemGroup).line_total_sen).toBe(2 * 123456);
  });

  test('from_mrp rides through — it decides whether the SO quota locks', () => {
    expect(poConvertLineRow('po-1', line, true, line.itemGroup).from_mrp).toBe(true);
    expect(poConvertLineRow('po-1', line, false, line.itemGroup).from_mrp).toBe(false);
  });

  test('the photo array is the line’s OWN, never shared or deduplicated', () => {
    const a = poConvertLineRow('po-1', line, false, line.itemGroup);
    const b = poConvertLineRow('po-1', { ...line, soItemId: 'si-2' }, false, line.itemGroup);
    expect(a.photo_urls).toEqual(line.photoUrls);
    expect(b.photo_urls).toEqual(line.photoUrls);
  });

  test('the SO line remark becomes the PO line notes, which the PO PDF prints as Remark', () => {
    expect(poConvertLineRow('po-1', line, false, line.itemGroup).notes).toBe('No armrest stitching');
    expect(poConvertLineRow('po-1', { ...line, remark: null }, false, line.itemGroup).notes).toBeNull();
  });

  test('a line with no variants still gets a row, with a null summary', () => {
    const row = poConvertLineRow('po-1', { ...line, variants: null, itemGroup: null }, false, null);
    expect(row.variants).toBeNull();
    expect(row.description2).toBeNull();
  });
  test('the RESOLVED group is stored, not the group that arrived on the line', () => {
    const row = poConvertLineRow('po-1', { ...line, itemGroup: 'others' }, false, 'sofa');
    expect(row.item_group).toBe('sofa');
  });

  test('description2 is summarised from the RESOLVED group, so the two cannot drift', () => {
    const row = poConvertLineRow('po-1', { ...line, itemGroup: 'others' }, false, 'sofa');
    expect(row.item_group).toBe('sofa');
    expect(row.description2).toBe(buildVariantSummary('sofa', line.variants) || null);
  });
});
