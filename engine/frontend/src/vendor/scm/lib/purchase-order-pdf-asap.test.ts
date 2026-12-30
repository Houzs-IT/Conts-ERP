// CONTS-0138 (Hub, 22 Dec 2026): a PO whose delivery is ASAP prints ASAP in the
// "Delivery Date" cell. A dated PO prints its date, as before.
import { describe, expect, it } from 'vitest';
import { deliveryDateCell } from './purchase-order-pdf';
import { fmtDocDate } from './pdf-common';

describe('the printed Delivery Date cell', () => {
  it('prints ASAP when the PO is ASAP and no revised date is set', () => {
    expect(deliveryDateCell(null, true)).toBe('ASAP');
  });

  it('prints nothing for a PO with no date and not ASAP, as before', () => {
    expect(deliveryDateCell(null, false)).toBe('');
    expect(deliveryDateCell(null, undefined)).toBe('');
  });

  it('prints the date for a dated PO, never ASAP', () => {
    expect(deliveryDateCell('2027-01-15', false)).toBe(fmtDocDate('2027-01-15'));
    expect(deliveryDateCell('2027-01-15', undefined)).toBe(fmtDocDate('2027-01-15'));
  });
});
