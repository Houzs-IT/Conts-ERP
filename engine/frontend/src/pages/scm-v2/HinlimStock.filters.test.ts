import { describe, expect, it } from 'vitest';
import { matchesStockFilters, NO_STOCK_FILTERS } from './HinlimStock';

const mayaTable = {
  hinlimId: '133064', name: 'MAYA COFFEE TABLE 109', description: 'Maya coffee table in Cocoa colour',
  style: 'MAYA', group: 'LIVING', subgroup: 'OCCASIONAL', category: 'NUHOOM - BASIC', colour: '109 COCOA',
  size: 'L1100', material: 'OAK+MDF+VENEER', qty: 0, poQty: 0, poEta: null, rrpRm: 120, lastModified: '2026-10-01',
  productCode: null, photoUrl: null, thumbUrl: null,
};

describe('matchesStockFilters', () => {
  it('keeps every row when no filter is set', () => {
    expect(matchesStockFilters(mayaTable, NO_STOCK_FILTERS)).toBe(true);
  });

  it('searches Id, name, description and material without case', () => {
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, search: '133064' })).toBe(true);
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, search: 'cocoa colour' })).toBe(true);
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, search: 'veneer' })).toBe(true);
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, search: 'sofa' })).toBe(false);
  });

  it('matches style, group and category exactly', () => {
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, style: 'MAYA', group: 'LIVING' })).toBe(true);
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, category: 'NUHOOM - PREMIUM' })).toBe(false);
  });

  it('splits stock into in stock, zero, and zero with no PO', () => {
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, stock: 'inStock' })).toBe(false);
    expect(matchesStockFilters(mayaTable, { ...NO_STOCK_FILTERS, stock: 'zeroNoPo' })).toBe(true);
    expect(matchesStockFilters({ ...mayaTable, poQty: 4 }, { ...NO_STOCK_FILTERS, stock: 'zeroNoPo' })).toBe(false);
    expect(matchesStockFilters({ ...mayaTable, poQty: 4 }, { ...NO_STOCK_FILTERS, stock: 'zero' })).toBe(true);
  });
});
