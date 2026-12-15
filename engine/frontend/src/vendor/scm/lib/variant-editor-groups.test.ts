import { describe, expect, it } from 'vitest';
import { curtainLayerOf, purchaseLineVariantCategory, showsVariantEditor } from './variant-editor-groups';

describe('curtainLayerOf', () => {
  it('reads a line with no layer picked as single', () => {
    expect(curtainLayerOf({})).toBe('SINGLE');
    expect(curtainLayerOf({ curtainLayer: '' })).toBe('SINGLE');
  });

  it('reads double only when double was picked', () => {
    expect(curtainLayerOf({ curtainLayer: 'DOUBLE' })).toBe('DOUBLE');
    expect(curtainLayerOf({ curtainLayer: 'SINGLE' })).toBe('SINGLE');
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
