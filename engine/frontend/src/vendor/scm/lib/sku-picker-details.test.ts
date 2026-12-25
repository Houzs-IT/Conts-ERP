import { describe, expect, it } from 'vitest';
import { pickerDetails } from './sku-picker-details';

describe('pickerDetails', () => {
  it('shows code, unit and selling price but no supplier', () => {
    const text = pickerDetails({ code: 'BI-001', name: 'Built-in swing door', uom: 'FT', sell_price_sen: 25000 });
    expect(text).toContain('Code: BI-001');
    expect(text).toContain('Unit: FT');
    expect(text).toContain('Selling price:');
    expect(text.toLowerCase()).not.toContain('supplier');
  });
});
