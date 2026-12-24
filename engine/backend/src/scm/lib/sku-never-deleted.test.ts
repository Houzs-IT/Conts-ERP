import { describe, expect, it } from 'vitest';
import { skusAreNeverDeleted } from './sku-never-deleted';

const dbAnswering = (value: string | null | Error) => ({
  prepare: () => ({ bind: () => ({ first: async () => { if (value instanceof Error) throw value; return value === null ? null : { value }; } }) }),
});

describe('a SKU is never deleted on Conts (owner, 24 Dec 2026)', () => {
  it('keeps every SKU when the install runs renovation Projects', async () => {
    expect(await skusAreNeverDeleted({ DB: dbAnswering('renovation') })).toBe(true);
  });
  it('leaves the Houzs setup-phase delete alone elsewhere', async () => {
    expect(await skusAreNeverDeleted({ DB: dbAnswering('exhibition') })).toBe(false);
    expect(await skusAreNeverDeleted({ DB: dbAnswering(null) })).toBe(false);
    expect(await skusAreNeverDeleted({})).toBe(false);
  });
  it('refuses when the setting cannot be read', async () => {
    expect(await skusAreNeverDeleted({ DB: dbAnswering(new Error('timeout')) })).toBe(true);
  });
});
