import { describe, expect, it } from 'vitest';
import { supplierBlock } from './pdf-party-blocks';

describe('supplierBlock', () => {
  it('labels the supplier name as Supplier, never Customer', () => {
    const b = supplierBlock({ name: 'ABC Glass Sdn Bhd' });
    expect(b.rows[0]).toEqual(['Supplier', 'ABC Glass Sdn Bhd']);
    expect(b.rows.some(([label]) => label === 'Customer')).toBe(false);
  });
});
