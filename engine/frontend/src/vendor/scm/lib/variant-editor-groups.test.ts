import { describe, expect, it } from 'vitest';
import { extraFabricCodesOf, purchaseLineVariantCategory, showsVariantEditor } from './variant-editor-groups';

describe('extraFabricCodesOf', () => {
  it('reads a line with no extra fabrics as an empty list', () => {
    expect(extraFabricCodesOf({})).toEqual([]);
    expect(extraFabricCodesOf({ extraFabricCodes: 'CT-204' })).toEqual([]);
  });

  it('keeps every extra fabric row in order, including a row still being picked', () => {
    expect(extraFabricCodesOf({ fabricCode: 'CT-204', extraFabricCodes: ['SH-12', ''] })).toEqual(['SH-12', '']);
  });
});

describe('purchaseLineVariantCategory', () => {
  it('reads a SOFT line with a CURTAIN_BLINDS SKU as curtain, so the PO shows its fabric picker', () => {
    const variantCategory = purchaseLineVariantCategory('soft', { category: 'SOFT', sub_category: 'CURTAIN_BLINDS' });
    expect(variantCategory).toBe('curtain');
    expect(showsVariantEditor(variantCategory)).toBe(true);
  });

  it('keeps the line category for every other SKU', () => {
    expect(purchaseLineVariantCategory('sofa', { category: 'SOFA' })).toBe('sofa');
    expect(purchaseLineVariantCategory('soft', { category: 'SOFT', sub_category: 'CUSHION' })).toBe('soft');
  });

  it('keeps the line category when the code matches no SKU', () => {
    expect(purchaseLineVariantCategory('bedframe', undefined)).toBe('bedframe');
    expect(purchaseLineVariantCategory(undefined, undefined)).toBe('');
  });
});
