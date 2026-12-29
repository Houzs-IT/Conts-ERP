import { describe, expect, it } from 'vitest';
import { tinSizeLabelOf } from './sku-items';

describe('tinSizeLabelOf', () => {
  it.each([['5', '5L'], ['2.5', '2.5L'], ['05', '5L'], ['5.0', '5L']])('saves %s as %s', (litres, label) => {
    expect(tinSizeLabelOf(litres)).toBe(label);
  });
  it.each(['', '0', '.'])('refuses "%s"', (litres) => {
    expect(tinSizeLabelOf(litres)).toBeNull();
  });
});
