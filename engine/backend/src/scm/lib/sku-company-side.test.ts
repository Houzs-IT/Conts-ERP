import { describe, expect, it } from 'vitest';
import { applyCompanySides, parseBrandingFilter, parseCompanySide } from './sku-company-side';

/* A fake database: SKU sides by code, and the caller's company in conts_staff. */
function ctxWith(sides: Record<string, string | null>, callerSide: string | null, opts: { allPerms?: boolean } = {}) {
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        all: async () => ({ results: (JSON.parse(String(args[0])) as string[]).map((code) => ({ code, side: sides[code] ?? null })) }),
        first: async () => (sql.includes('conts_staff') ? { side: callerSide } : null),
        run: async () => ({}),
      }),
    }),
  };
  return { env: { DB: db }, get: () => ({ email: 'a@theconts.com', permissions: opts.allPerms ? ['*'] : ['scm.sales.orders'] }) };
}

const rows = () => [{ code: 'A' }, { code: 'B' }, { code: 'C' }] as Array<{ code: string; companySide?: 'conts' | 'dream_crafter' | null }>;

describe('SKUs by company (staff list 24 Dec 2026)', () => {
  it('a Dream Crafter person is not offered The Conts SKUs; shared ones stay', async () => {
    const out = await applyCompanySides(ctxWith({ A: 'conts', B: 'dream_crafter', C: null }, 'dream_crafter'), 1, rows());
    expect(out.map((p) => p.code)).toEqual(['B', 'C']);
    expect(out.map((p) => p.companySide)).toEqual(['dream_crafter', null]);
  });
  it('people on both companies and management see every SKU, each marked with its company', async () => {
    expect((await applyCompanySides(ctxWith({ A: 'conts', B: 'dream_crafter' }, 'both'), 1, rows())).map((p) => p.code)).toEqual(['A', 'B', 'C']);
    expect((await applyCompanySides(ctxWith({ A: 'conts' }, 'dream_crafter', { allPerms: true }), 1, rows())).map((p) => p.code)).toEqual(['A', 'B', 'C']);
  });
  it('reads the company as one of two words, or both', () => {
    expect(parseCompanySide('conts')).toBe('conts');
    expect(parseCompanySide(null)).toBeNull();
    expect(parseCompanySide('')).toBeNull();
    expect(parseCompanySide('houzs')).toBe('invalid');
  });
});

describe('parseBrandingFilter', () => {
  it('reads one brand, the unbranded, or no filter', () => {
    expect(parseBrandingFilter('conts')).toBe('conts');
    expect(parseBrandingFilter('dream_crafter')).toBe('dream_crafter');
    expect(parseBrandingFilter('none')).toBe('none');
    expect(parseBrandingFilter(undefined)).toBeNull();
    expect(parseBrandingFilter('both')).toBeNull();
  });
});
