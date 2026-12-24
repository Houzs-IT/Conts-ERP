import { afterEach, describe, expect, test, vi } from 'vitest';
import { todayMyt } from './dates';

describe('todayMyt', () => {
  afterEach(() => { vi.useRealTimers(); });

  test('07:30 Malaysia time is still today, not yesterday', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-07T23:30:00Z'));
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-07');
    expect(todayMyt()).toBe('2026-11-08');
  });

  test('late evening stays on the same day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-08T15:59:00Z'));
    expect(todayMyt()).toBe('2026-11-08');
    expect(todayMyt(-1)).toBe('2026-11-07');
  });
});
