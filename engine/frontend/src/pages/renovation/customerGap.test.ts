import { describe, expect, it } from 'vitest';
import { customerGap } from './customerGap';

describe('what the customer box still needs', () => {
  it('names both when both are missing', () => {
    expect(customerGap(' ', '')).toBe('Enter the customer name and a valid phone number.');
  });
  it('names only the one that is missing', () => {
    expect(customerGap('', '+60123456789')).toBe('Enter the customer name.');
    expect(customerGap('Ali', '+60123')).toBe('Enter a valid phone number.');
    expect(customerGap('Ali', '+60123456789')).toBeNull();
  });
  it('leaves a phone the quotation already has alone', () => {
    expect(customerGap('', null)).toBe('Enter the customer name.');
    expect(customerGap('Ali', null)).toBeNull();
  });
});
