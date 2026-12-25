import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIST_MEMORY_KEY, isMonth, isMonthOrEmpty, isString, oneOf, useListMemory } from './useListMemory';

describe('useListMemory', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps a list search when the page is left and opened again', () => {
    const first = renderHook(() => useListMemory('packages', 'q', '', isString));
    act(() => first.result.current[1]('tower'));
    first.unmount();
    const again = renderHook(() => useListMemory('packages', 'q', '', isString));
    expect(again.result.current[0]).toBe('tower');
  });

  it('starts fresh when the stored value is no longer a valid option', () => {
    sessionStorage.setItem(LIST_MEMORY_KEY, JSON.stringify({ 'credit-notes.status': 'GONE' }));
    const { result } = renderHook(() => useListMemory('credit-notes', 'status', 'ALL', oneOf('ALL', 'DRAFT')));
    expect(result.current[0]).toBe('ALL');
  });

  it('a remembered month is a YYYY-MM month, or every month where the list allows it', () => {
    expect(isMonth('2026-12')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isMonth('')).toBe(false);
    expect(isMonthOrEmpty('')).toBe(true);
    expect(isMonthOrEmpty('Dec 2026')).toBe(false);
  });

  it('keeps each list apart', () => {
    const a = renderHook(() => useListMemory('a', 'q', '', isString));
    act(() => a.result.current[1]('x'));
    const b = renderHook(() => useListMemory('b', 'q', '', isString));
    expect(b.result.current[0]).toBe('');
  });
});
