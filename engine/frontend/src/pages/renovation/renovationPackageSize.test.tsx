/* Experience walk W1-15: "Save as package" listed "RN-FLOORING ... 7 SQFT", and the saved package showed Qty 1 with no
   size. A measured line is one piece plus its size (the decimal-qty rule): the size goes into the package, and the
   package shows it ("7 SQFT") and prices the line by it, instead of a "1" that invited someone to type 7 and get 49. */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DocLine, DocSection } from '../../lib/renovation/api';
import type { PackageSection } from '../../lib/renovation/renovationPackagesApi';
import { forPackage } from '../../lib/renovation/renovationPackagesApi';
import { sectionsForSave } from '../../lib/renovation/api';
import { packageSectionsToSave } from './renovationPackageSave';
import { lineAmountSen, measuredSize, PackageLinesTable } from './RenovationPackageLines';

const line = (over: Partial<DocLine>): DocLine => ({
  kind: 'ITEM', room: 'Living hall', itemCode: 'RN-FLOORING', description: 'Vinyl flooring', qty: 1, measure: '7.000', measureUom: 'SQFT', uom: 'SQFT',
  unitPriceSen: 800, listPriceSen: null, discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: null, supplierId: null,
  unitCostSen: 0, stageCode: null, pageBreakBefore: false, remark: '', variants: {}, ...over,
}) as DocLine;
const section = (lines: DocLine[]): DocSection => ({ heading: 'Living hall', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines });

describe('a measured line saved as a package', () => {
  it('keeps its size all the way to what is sent', () => {
    const saved = packageSectionsToSave([section([line({})])], { '0_0': true }, 'PACKAGE');
    expect(saved[0].lines[0]).toMatchObject({ qty: 1, measure: '7.000', measureUom: 'SQFT' });
    const sent = sectionsForSave(saved.map(forPackage)) as Array<{ lines: Array<{ qty: number; measure: string | null; measureUom: string | null }> }>;
    expect(sent[0].lines[0]).toMatchObject({ qty: 1, measure: '7.000', measureUom: 'SQFT' });
  });

  it('reads as its size, and is priced by it', () => {
    expect(measuredSize({ measure: '7.000', measureUom: 'SQFT' })).toBe('7 SQFT');
    expect(measuredSize({ measure: '2.5', measureUom: 'FT' })).toBe('2.5 FT');
    expect(measuredSize({ measure: null, measureUom: null })).toBeNull();
    expect(lineAmountSen({ skuPriceSen: 800, qty: 1, measure: '7.000' })).toBe(5600);
    expect(lineAmountSen({ skuPriceSen: 800, qty: 3, measure: null })).toBe(2400);
  });

  it('the package editor shows "7 SQFT" in the Qty column, not a Qty box holding 1', () => {
    const sections: PackageSection[] = [{ ...section([]), lines: [{ ...line({}), skuPriceSen: 800, skuName: 'Vinyl flooring' }] }];
    render(<PackageLinesTable sections={sections} onChange={() => {}} disabled showAreas={false} showSla={false} />);
    const row = screen.getByText('Vinyl flooring').closest('tr') as HTMLElement;
    expect(within(row).getByText('7 SQFT')).toBeTruthy();
    expect(within(row).queryByLabelText('Qty')).toBeNull();
    expect(within(row).getByText('RM 56.00')).toBeTruthy();
  });
});
