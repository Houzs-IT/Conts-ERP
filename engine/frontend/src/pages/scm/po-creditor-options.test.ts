import { describe, expect, it } from 'vitest';
import { creditorIdsForLines } from './po-creditor-options';

describe('creditorIdsForLines', () => {
  it('offers every supplier of a single transferred SKU', () => {
    expect(creditorIdsForLines([['sup-a', 'sup-b']], '')).toEqual(new Set(['sup-a', 'sup-b']));
  });

  it('offers only suppliers that sell every transferred SKU', () => {
    expect(creditorIdsForLines([['sup-a', 'sup-b'], ['sup-b', 'sup-c']], '')).toEqual(new Set(['sup-b']));
  });

  it('ignores SKUs no supplier sells', () => {
    expect(creditorIdsForLines([['sup-a', 'sup-b'], []], '')).toEqual(new Set(['sup-a', 'sup-b']));
  });

  it('keeps the chosen creditor even when it does not sell the SKUs', () => {
    expect(creditorIdsForLines([['sup-a']], 'sup-z')).toEqual(new Set(['sup-a', 'sup-z']));
  });

  it('offers every creditor while bindings load, with no transferred lines, or when no SKU has a supplier', () => {
    expect(creditorIdsForLines(null, '')).toBeNull();
    expect(creditorIdsForLines([], '')).toBeNull();
    expect(creditorIdsForLines([[], []], '')).toBeNull();
  });
});
