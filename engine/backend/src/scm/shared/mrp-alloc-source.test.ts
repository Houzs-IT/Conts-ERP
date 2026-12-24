import { describe, expect, test } from 'vitest';
import { allocSourceOf, allocSourceCoveringPo } from './mrp-alloc-source';

describe('allocSourceOf — is this demand covered, and by what', () => {
  test('no shortage and no PO is STOCK, not po', () => {
    expect(allocSourceOf(0, null)).toBe('stock');
  });

  test('a shortage wins over a covering PO', () => {
    expect(allocSourceOf(3, 'HC-PO-2608-001')).toBe('shortage');
  });

  test('covered by a PO that names itself', () => {
    expect(allocSourceOf(0, 'HC-PO-2608-001')).toBe('po');
  });

  const UNNAMEABLE: Array<[string, string | null | undefined]> = [
    ['empty', ''], ['whitespace', '   '], ['null', null], ['absent', undefined],
  ];
  test.each(UNNAMEABLE)('an %s PO number is not a PO', (_label, poNumber) => {
    expect(allocSourceOf(0, poNumber)).toBe('stock');
  });

  test('a missing shortage figure reads as none', () => {
    expect(allocSourceOf(null, null)).toBe('stock');
    expect(allocSourceOf(undefined, 'HC-PO-2608-001')).toBe('po');
  });

  test('a negative shortage is not a shortage', () => {
    expect(allocSourceOf(-2, null)).toBe('stock');
  });
});

describe('allocSourceCoveringPo — is a PO involved in this line', () => {
  test('a named PO wins even when the line is still short', () => {
    expect(allocSourceCoveringPo(3, 'HC-PO-2608-001')).toBe('po');
    expect(allocSourceOf(3, 'HC-PO-2608-001')).toBe('shortage');
  });

  test('short with no PO is still a shortage', () => {
    expect(allocSourceCoveringPo(3, null)).toBe('shortage');
  });

  test('nothing short and no PO is stock here too', () => {
    expect(allocSourceCoveringPo(0, null)).toBe('stock');
  });

  test('an unnameable PO is not a PO here either', () => {
    expect(allocSourceCoveringPo(0, '  ')).toBe('stock');
    expect(allocSourceCoveringPo(3, '  ')).toBe('shortage');
  });
});
