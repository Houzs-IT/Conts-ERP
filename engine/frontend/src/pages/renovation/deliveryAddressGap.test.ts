import { describe, expect, it } from 'vitest';
import { deliveryAddressFromRefusal, deliveryAddressGap, quotationAddressGap } from './deliveryAddressGap';

const full = { address1: 'A-17-20', address2: 'Jalan Jelatek', state: 'Selangor', city: 'Ampang', postcode: '68000', country: '' };

describe('what the quotation form says the sales order still needs (walk W1-1)', () => {
  it('names the picked parts neither the quotation nor its project has, the quotation first', () => {
    expect(quotationAddressGap({}, null)).toEqual(['state', 'city', 'postcode']);
    expect(quotationAddressGap({ state: 'Selangor' }, { state: '', city: 'Ampang', postcode: '' })).toEqual(['postcode']);
    expect(quotationAddressGap({ state: ' ', city: '', postcode: '68000' }, { state: 'Selangor', city: 'Ampang', postcode: '' })).toEqual([]);
  });
});

describe('what the delivery address box still needs', () => {
  it('names only the parts that are missing', () => {
    expect(deliveryAddressGap(full)).toBeNull();
    expect(deliveryAddressGap({ ...full, state: ' ', postcode: '' })).toBe('Enter the state, postcode.');
  });
  it('starts from the address the server already has', () => {
    expect(deliveryAddressFromRefusal({ deliveryAddress: { address1: 'A-17-20', city: 5 } })).toEqual({
      address1: 'A-17-20', address2: '', state: '', city: '', postcode: '', country: '',
    });
    expect(deliveryAddressFromRefusal({})).toBeUndefined();
  });
});
