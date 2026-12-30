import { expect, it } from 'vitest';
import { instantToMytLocal, mytLocalToInstant } from './dates';

it("a driver's arrival stamp shows, and saves back, on the Malaysian clock", () => {
  expect(instantToMytLocal('2026-12-30T03:00:00.000Z')).toBe('2026-12-30T11:00');
  expect(new Date(mytLocalToInstant('2026-12-30T11:00') ?? '').toISOString()).toBe('2026-12-30T03:00:00.000Z');
  expect(instantToMytLocal(null)).toBe('');
  expect(mytLocalToInstant('')).toBeNull();
});
