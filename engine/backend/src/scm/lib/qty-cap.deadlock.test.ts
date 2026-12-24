import { describe, expect, it } from 'vitest';
import { DEADLOCK_RETRY, isDeadlock } from './qty-cap';

describe('isDeadlock', () => {
  it('names 40P01 only', () => {
    expect(isDeadlock({ code: '40P01' })).toBe(true);
    expect(isDeadlock({ code: 'P0409' })).toBe(false);
    expect(isDeadlock(null)).toBe(false);
  });
  it('the answer says nothing was saved', () => {
    expect(DEADLOCK_RETRY.error).toBe('busy_retry');
    expect(DEADLOCK_RETRY.message).toMatch(/nothing was saved.*try again/);
  });
});
