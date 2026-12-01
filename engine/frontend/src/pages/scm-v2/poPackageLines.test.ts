import { describe, expect, test } from 'vitest';
import { groupPackageLinesByMainSupplier, packageLinesForSupplier } from './poPackageLines';

const line = (itemCode: string | null, qty = 1, kind = 'ITEM') => ({ kind, itemCode, qty });

describe('a package added to a purchase order', () => {
  test('keeps only the lines this supplier sells, with the package quantity', () => {
    const bindings = [{ id: 'b1', item_code: 'SOFA-1' }, { id: 'b2', item_code: 'BED-1' }];
    const out = packageLinesForSupplier([line('SOFA-1', 2), line('LAMP-9'), line('BED-1', 3)], bindings);
    expect(out.picks).toEqual([{ binding: bindings[0], qty: 2 }, { binding: bindings[1], qty: 3 }]);
    expect(out.skippedCodes).toEqual(['LAMP-9']);
  });

  test('ignores text lines and lines with no product', () => {
    const out = packageLinesForSupplier([line(null), line('NOTE', 1, 'TEXT')], [{ item_code: 'NOTE' }]);
    expect(out).toEqual({ picks: [], skippedCodes: [] });
  });
});

describe('choosing the supplier for a package on a purchase order', () => {
  const kitLine = (itemCode: string | null, supplierId: string | null, qty = 1, kind = 'ITEM') => ({ kind, itemCode, qty, supplierId });

  test('groups the products by main supplier, biggest group first, products with no main supplier last', () => {
    const groups = groupPackageLinesByMainSupplier([
      kitLine('LAMP-9', null), kitLine('SOFA-1', 'houzs', 2), kitLine('TABLE-3', 'hookka'), kitLine('BED-1', 'houzs', 3),
    ]);
    expect(groups).toEqual([
      { supplierId: 'houzs', items: [{ itemCode: 'SOFA-1', qty: 2 }, { itemCode: 'BED-1', qty: 3 }] },
      { supplierId: 'hookka', items: [{ itemCode: 'TABLE-3', qty: 1 }] },
      { supplierId: null, items: [{ itemCode: 'LAMP-9', qty: 1 }] },
    ]);
  });

  test('leaves out text lines and lines with no product', () => {
    expect(groupPackageLinesByMainSupplier([kitLine(null, 'houzs'), kitLine('NOTE', 'houzs', 1, 'TEXT')])).toEqual([]);
  });
});
