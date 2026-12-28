import { describe, expect, it } from 'vitest';
import { monthBounds, monthLabel, shiftMonth, validMonth, withMonth } from './pvMonth';

describe('Payment vouchers month filter', () => {
  it('takes only a real YYYY-MM from the address', () => {
    expect(validMonth('2026-12')).toBe('2026-12');
    expect(validMonth('2026-13')).toBeNull();
    expect(validMonth('')).toBeNull();
    expect(validMonth(null)).toBeNull();
  });
  it('spans the whole month, February and leap years included', () => {
    expect(monthBounds('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
  it('steps across the year', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-07', 0)).toBe('2026-07');
    expect(monthLabel('2026-12')).toBe('Dec 2026');
  });
  it('is the month, narrowed by the Date column filter, and nothing without a month', () => {
    expect(withMonth(null, { from: '2026-11-05' })).toEqual({ from: '2026-11-05' });
    expect(withMonth('2026-11', {})).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(withMonth('2026-11', { from: '2026-11-10', to: '2027-01-01' })).toEqual({ from: '2026-11-10', to: '2026-11-30' });
  });
});
