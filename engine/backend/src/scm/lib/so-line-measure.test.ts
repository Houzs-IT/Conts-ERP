import { describe, expect, test } from 'vitest';
import { isMeasureError, measureLabel, measuredLineFields, measuredSen, requestedMeasure } from './so-line-measure';
import { poConvertLineRow, type PoConvertLine } from './po-convert-line';

/* Owner, 2 Dec 2026 (option A): a 20.5 FT curtain is one piece priced 20.5 x the rate; its PO buys that size. */
describe('measured sales order lines', () => {
  test('a size on a measured SKU is accepted, rounded like the quotation', () => {
    expect(requestedMeasure(20.5, 'ft')).toEqual({ milli: 20500, uom: 'FT' });
    expect(measuredSen(20500, 1999)).toBe(40980);
  });

  test('a size on a counted SKU, a negative or a 4-decimal size is refused', () => {
    expect(isMeasureError(requestedMeasure(1.5, 'PCS'))).toBe(true);
    expect(isMeasureError(requestedMeasure(-2, 'FT'))).toBe(true);
    expect(isMeasureError(requestedMeasure('1.2345', 'FT'))).toBe(true);
  });

  test('no size key leaves the line alone; null clears it', () => {
    expect(requestedMeasure(undefined, 'FT')).toBeUndefined();
    expect(requestedMeasure(null, 'FT')).toBeNull();
  });

  test('the stored line is one piece: unit price and cost are the whole piece, the rate rides along', () => {
    expect(measuredLineFields({ milli: 20500, uom: 'FT' }, 1000, 400)).toEqual({
      qty: 1, unit_price_sen: 20500, line_cost_sen: 8200, unit_cost_sen: 8200, measure: '20.5', measure_uom: 'FT', measure_rate_sen: 1000,
    });
    expect(measureLabel('20.500', 'ft')).toBe('20.5 FT');
  });

  test('the PO line of a measured SO line costs the piece and names the size, not a sell price', () => {
    const line: PoConvertLine = {
      itemCode: 'CUR-GEN-DOUBLE', itemName: 'Curtain', qty: 1, supplierSku: '', unitPriceSen: 400, warehouseId: null, deliveryDate: null,
      itemGroup: 'soft', variants: null, soItemId: 'so-1', photoUrls: [], remark: null, measure: '20.5', measureUom: 'FT',
    };
    const row = poConvertLineRow('po-1', line, true, 'soft');
    expect(row.qty).toBe(1);
    expect(row.unit_price_sen).toBe(8200);
    expect(row.line_total_sen).toBe(8200);
    expect(row.description2).toBe('20.5 FT');
  });

  test('a counted SO line converts exactly as before', () => {
    const row = poConvertLineRow('po-1', {
      itemCode: 'X', itemName: 'X', qty: 3, supplierSku: '', unitPriceSen: 400, warehouseId: null, deliveryDate: null,
      itemGroup: 'others', variants: null, soItemId: null, photoUrls: [], remark: null,
    }, false, 'others');
    expect(row.unit_price_sen).toBe(400);
    expect(row.line_total_sen).toBe(1200);
    expect(row.description2).toBeNull();
  });
});
