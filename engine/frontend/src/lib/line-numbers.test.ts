import { describe, expect, it } from 'vitest';
import { lineNumbersWhere, lineRefs, noProductMessage } from './line-numbers';

describe('an error about a line says which line', () => {
  it('names one, two or more lines in screen order', () => {
    expect(lineRefs([3])).toBe('Line 3');
    expect(lineRefs([5, 2])).toBe('Lines 2 and 5');
    expect(lineRefs([7, 2, 5, 2])).toBe('Lines 2, 5 and 7');
  });
  it('counts from 1 by position among all the rows shown', () => {
    expect(lineNumbersWhere(['SKU-A', '', 'SKU-B', ''], (itemCode) => !itemCode)).toEqual([2, 4]);
  });
  it('agrees the sentence with the number of lines', () => {
    expect(noProductMessage([3])).toBe('Line 3 has no product. Choose one or remove the line.');
    expect(noProductMessage([3], 'Kitchen')).toBe('Line 3 (Kitchen) has no product. Choose one or remove the line.');
    expect(noProductMessage([2, 5], 'Kitchen')).toBe('Lines 2 and 5 have no product. Choose one for each or remove those lines.');
    expect(noProductMessage([])).toBe('A line has no product. Choose one or remove the line.');
  });
});
