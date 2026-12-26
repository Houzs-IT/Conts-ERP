import { describe, expect, test } from 'vitest';
import { belowZeroNote, ledgerMismatchNote } from './stockMarks';

describe('a mark on a stock figure always comes with words (walk W4-23)', () => {
  test('below zero says so; zero, a positive figure or no figure says nothing', () => {
    expect(belowZeroNote(-923)).toBe('Below zero: used before it was received.');
    expect(belowZeroNote(-1)).toBe('Below zero: used before it was received.');
    expect(belowZeroNote(0)).toBeNull();
    expect(belowZeroNote(8)).toBeNull();
    expect(belowZeroNote(null)).toBeNull();
    expect(belowZeroNote(undefined)).toBeNull();
  });

  test('the warning sign names both figures, which one the row shows, and how to settle it', () => {
    const note = ledgerMismatchNote(6, 8);
    expect(note).toContain('the stock movements give 6');
    expect(note).toContain('the stock lots give 8');
    expect(note).toContain('This row shows the stock lots.');
    expect(note).toContain('Reconcile a SKU');
    expect(note).not.toMatch(/ledger/i);
  });
});
