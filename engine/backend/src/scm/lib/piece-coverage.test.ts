import { expect, it } from 'vitest';
import { parsePieceCoverage, readPieceCoverage } from './piece-coverage';

it('reads a cell as a number and its unit', () => {
  expect(parsePieceCoverage('24 sqft')).toEqual({ amount: 24, unit: 'sqft' });
  expect(parsePieceCoverage('2,240SQFT')).toEqual({ amount: 2240, unit: 'sqft' });
  expect(parsePieceCoverage('2.44 m')).toEqual({ amount: 2.44, unit: 'm' });
});
it.each(['24', 'sqft', '0 sqft', '0.0001 ft', '2,44 m', '-8 ft', '24 pcs'])('refuses %s', (typedText) => {
  expect(parsePieceCoverage(typedText)).toBe('invalid');
});
it('clears with null and refuses half a pair', () => {
  expect(readPieceCoverage(null)).toBeNull();
  expect(readPieceCoverage({ amount: 24 })).toBe('invalid');
});
