/* The owner's rule for a typed number (26 Dec 2026): what was typed stands; it is kept, red with the reason. */
import { describe, expect, it } from 'vitest';
import { billQtyProblem, receiveQtyProblem } from './typedQty';

describe('a quantity typed on a goods receipt', () => {
  it('over what the PO has left: says how many are left (walk W3-22: 20 on a line of 12)', () => {
    expect(receiveQtyProblem(20, 12)).toBe('Only 12 left to receive on this PO.');
    expect(receiveQtyProblem(12, 12)).toBeNull();
  });
  it('not whole: says pieces are counted (walk W3-23: 5.5)', () => {
    expect(receiveQtyProblem(5.5, 12)).toBe('Whole numbers only: a goods receipt counts pieces.');
  });
  it('a line with no PO has nothing left to exceed', () => {
    expect(receiveQtyProblem(40, null)).toBeNull();
    expect(receiveQtyProblem(0.5, null)).toBe('Whole numbers only: a goods receipt counts pieces.');
  });
});

describe('a quantity typed to bill a goods receipt line', () => {
  it('over what is left to bill, or not whole', () => {
    expect(billQtyProblem(20, 12)).toBe('Only 12 left to bill on this goods receipt line.');
    expect(billQtyProblem(6.5, 12)).toBe('Whole numbers only: an invoice line counts pieces.');
    expect(billQtyProblem(6, 12)).toBeNull();
    expect(billQtyProblem(3, null)).toBeNull();
  });
});
