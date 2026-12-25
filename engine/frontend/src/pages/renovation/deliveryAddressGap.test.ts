import { describe, expect, it } from 'vitest';
import { deliveryAddressFromRefusal, deliveryAddressGap } from './deliveryAddressGap';

const full = { address1: 'A-17-20', address2: 'Jalan Jelatek', state: 'Selangor', city: 'Ampang', postcode: '68000', country: '' };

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
