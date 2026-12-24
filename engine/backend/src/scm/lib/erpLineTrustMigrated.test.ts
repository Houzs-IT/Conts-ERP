import { describe, expect, it } from 'vitest';
import { erpLineTrust } from './mfg-pricing-recompute';

describe('erpLineTrust — the migrated marker', () => {
  it('a MIGRATED line trusts its stored price, zero included', () => {
    expect(erpLineTrust(false, 12345, undefined, true)).toBe('including-zero');
    expect(erpLineTrust(false, 0, undefined, true)).toBe('including-zero');
  });

  it('a native line keeps the old answers exactly', () => {
    expect(erpLineTrust(false, 12345, undefined, false)).toBe(true);
    expect(erpLineTrust(false, 0, undefined, false)).toBe(true);
    expect(erpLineTrust(false, 0, true, false)).toBe('operator-zero');
  });

  it('POS is never trusted, migrated or not — its 0 means "not provided"', () => {
    expect(erpLineTrust(true, 0, true, false)).toBe(false);
    expect(erpLineTrust(true, 0, true, true)).toBe(false);
    expect(erpLineTrust(true, 999, undefined, true)).toBe(false);
  });

  it('the migrated answer is NOT the same value as a native trusted one', () => {
    expect(erpLineTrust(false, 0, undefined, true))
      .not.toBe(erpLineTrust(false, 0, undefined, false));
  });
});
