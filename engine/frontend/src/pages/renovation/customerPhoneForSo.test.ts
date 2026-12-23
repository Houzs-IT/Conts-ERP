import { describe, expect, it } from 'vitest';
import { customerPhoneForSo } from './customerPhoneForSo';

describe('the phone typed when a quotation converts', () => {
  it('keeps a full number, Malaysian or not', () => {
    expect(customerPhoneForSo('+60123456789')).toBe('+60123456789');
    expect(customerPhoneForSo('+6591234567')).toBe('+6591234567');
  });
  it('drops the local 0 typed after +60', () => {
    expect(customerPhoneForSo('+600123456789')).toBe('+60123456789');
  });
  it('refuses an empty or half-typed number', () => {
    expect(customerPhoneForSo('')).toBeNull();
    expect(customerPhoneForSo('+6012345')).toBeNull();
  });
});
