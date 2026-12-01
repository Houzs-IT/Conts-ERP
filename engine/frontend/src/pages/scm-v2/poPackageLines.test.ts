import { describe, expect, test } from 'vitest';
import { describePackageItems, groupPackageLinesByMainSupplier, packageLinesForSupplier } from './poPackageLines';

const line = (itemCode: string | null, qty = 1, kind = 'ITEM', description = '') => ({ kind, itemCode, description, qty });

describe('a package added to a purchase order', () => {
  test('keeps only the lines this supplier sells, with the package quantity', () => {
    const bindings = [{ id: 'b1', item_code: 'SOFA-1' }, { id: 'b2', item_code: 'BED-1' }];
    const out = packageLinesForSupplier([line('SOFA-1', 2), line('LAMP-9', 1, 'ITEM', 'Floor lamp'), line('BED-1', 3)], bindings);
    expect(out.picks).toEqual([{ binding: bindings[0], qty: 2 }, { binding: bindings[1], qty: 3 }]);
    expect(out.skipped).toEqual([{ itemCode: 'LAMP-9', description: 'Floor lamp', qty: 1 }]);
  });

  test('ignores text lines and lines with no product', () => {
    const out = packageLinesForSupplier([line(null), line('NOTE', 1, 'TEXT')], [{ item_code: 'NOTE' }]);
    expect(out).toEqual({ picks: [], skipped: [] });
  });
});

describe('naming package products for people', () => {
  test('shows the description with the code, falls back to the code, and counts the rest', () => {
    const items = Array.from({ length: 10 }, (_, index) => ({ itemCode: `C-${index}`, description: index === 0 ? 'Queen mattress' : `Item ${index}`, qty: index === 0 ? 2 : 1 }));
    expect(describePackageItems(items)).toBe(
      'Queen mattress (C-0) x2, Item 1 (C-1), Item 2 (C-2), Item 3 (C-3), Item 4 (C-4), Item 5 (C-5), Item 6 (C-6), Item 7 (C-7) and 2 more',
    );
  });
});

describe('choosing the supplier for a package on a purchase order', () => {
  const kitLine = (itemCode: string | null, supplierId: string | null, qty = 1, kind = 'ITEM') => ({ kind, itemCode, description: '', qty, supplierId });

  test('groups the products by main supplier, biggest group first, products with no main supplier last', () => {
    const groups = groupPackageLinesByMainSupplier([
      kitLine('LAMP-9', null), kitLine('SOFA-1', 'houzs', 2), kitLine('TABLE-3', 'hookka'), kitLine('BED-1', 'houzs', 3),
    ]);
    expect(groups).toEqual([
      { supplierId: 'houzs', items: [{ itemCode: 'SOFA-1', description: 'SOFA-1', qty: 2 }, { itemCode: 'BED-1', description: 'BED-1', qty: 3 }] },
      { supplierId: 'hookka', items: [{ itemCode: 'TABLE-3', description: 'TABLE-3', qty: 1 }] },
      { supplierId: null, items: [{ itemCode: 'LAMP-9', description: 'LAMP-9', qty: 1 }] },
    ]);
  });

  test('leaves out text lines and lines with no product', () => {
    expect(groupPackageLinesByMainSupplier([kitLine(null, 'houzs'), kitLine('NOTE', 'houzs', 1, 'TEXT')])).toEqual([]);
  });
});
