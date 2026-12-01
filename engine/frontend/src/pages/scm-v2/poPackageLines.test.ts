import { describe, expect, test } from 'vitest';
import { packageLinesForSupplier } from './poPackageLines';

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
