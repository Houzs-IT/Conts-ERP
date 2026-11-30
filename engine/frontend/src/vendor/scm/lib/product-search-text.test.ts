import { describe, expect, test } from 'vitest';
import { cleanPastedSearchText, exactProductMatch } from './product-search-text';

const products = [
  { code: 'RN-PLASTER_CEILING', name: 'PLASTER CEILING @ LIVING ROOM + MASTER' },
  { code: 'RN-PROTECTION', name: 'FLOOR PROTECTION' },
  { code: 'RN-PROTECTION-2', name: 'FLOOR PROTECTION' },
];

describe('text pasted into the product picker', () => {
  test('a cell copied from Excel loses its tab, line break and non-breaking spaces', () => {
    expect(cleanPastedSearchText('PLASTER CEILING  @ LIVING ROOM + MASTER\t\r\n')).toBe('PLASTER CEILING @ LIVING ROOM + MASTER');
  });

  test('a pasted name or code that matches one product picks it, whatever the case', () => {
    expect(exactProductMatch(products, 'plaster ceiling @ living room + master')?.code).toBe('RN-PLASTER_CEILING');
    expect(exactProductMatch(products, ' rn-protection ')?.code).toBe('RN-PROTECTION');
  });

  test('a name two products share, or a partial name, picks nothing', () => {
    expect(exactProductMatch(products, 'FLOOR PROTECTION')).toBeNull();
    expect(exactProductMatch(products, 'PLASTER CEILING')).toBeNull();
    expect(exactProductMatch(products, '')).toBeNull();
  });
});
