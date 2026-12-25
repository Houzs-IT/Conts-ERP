import { describe, expect, it } from 'vitest';
import { overConvertMessage } from './po-over-convert';

describe('overConvertMessage', () => {
  it('names what is left to order', () => {
    expect(overConvertMessage({ requested: 5, remaining: 2 })).toBe('Only 2 of this sales-order line is still to be ordered, but 5 was entered. Lower the quantity to 2 or less.');
  });
  it('says when nothing is left', () => {
    expect(overConvertMessage({ requested: 3, remaining: 0 })).toMatch(/already fully ordered/);
  });
});
