import { describe, expect, it } from 'vitest';
import { docVariantLine, fabricCodesOfVariants } from './supplier-doc-data';

describe('curtain extra fabrics on printed documents', () => {
  it('collects the extra fabric codes so their supplier codes get looked up', () => {
    expect(fabricCodesOfVariants({ fabricCode: 'CT-204', extraFabricCodes: ['SH-12', ''] })).toEqual(['CT-204', 'SH-12']);
  });

  it('prints every fabric with its description and supplier code', () => {
    const supplierCodes = new Map([['CT-204', 'KN390-1'], ['SH-12', 'VL-77']]);
    const descriptions = new Map([['CT-204', 'CT-204 Blackout Grey'], ['SH-12', 'Sheer White']]);
    const printedLine = docVariantLine(
      { item_group: 'soft', variants: { fabricCode: 'CT-204', extraFabricCodes: ['SH-12'] } },
      supplierCodes, descriptions, { labelled: true },
    );
    expect(printedLine).toBe('Fabric: CT-204 Blackout Grey (KN390-1) + SH-12 Sheer White (VL-77)');
  });
});
