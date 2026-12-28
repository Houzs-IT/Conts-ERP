import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { restrictStringsToPool, restrictPricedToPool } from './maintenance-pools';

const REL = 'backend/src/scm/lib/allowed-options-check.ts';
const gateSource = (): string => {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(dir, REL);
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`${REL} not found above ${process.cwd()} — this test must never pass on an empty read`);
};

const MASTER = ['10"', '12“', '14”', 'TARONI', 'PC151'];

describe('an empty pool OPENS the picker, it never empties it', () => {
  it('strings: no pool means the whole master list', () => {
    expect(restrictStringsToPool(MASTER, [])).toEqual(MASTER);
    expect(restrictStringsToPool(MASTER, null)).toEqual(MASTER);
    expect(restrictStringsToPool(MASTER, undefined)).toEqual(MASTER);
  });

  it('priced options: no pool means the whole master list', () => {
    const opts = MASTER.map((value) => ({ value }));
    expect(restrictPricedToPool(opts, [])).toHaveLength(MASTER.length);
    expect(restrictPricedToPool(opts, null)).toHaveLength(MASTER.length);
  });

});

describe('a non-empty pool restricts the picker to exactly what the gate accepts', () => {
  it('offers the pool members and nothing else', () => {
    expect(restrictStringsToPool(MASTER, ['PC151'])).toEqual(['PC151']);
  });

  it('keeps a value already ON the line even when the pool no longer lists it', () => {
    expect(restrictStringsToPool(MASTER, ['PC151'], '10"')).toEqual(['10"', 'PC151']);
  });
});

describe('both sides normalise the SAME way — the TARONI class', () => {

  it('a pool entry with a TRAILING SPACE still offers its value', () => {
    expect(restrictStringsToPool(MASTER, ['TARONI '])).toEqual(['TARONI']);
  });

  it('a pool typed with a CURLY inch mark still offers the straight one', () => {
    expect(restrictStringsToPool(MASTER, ['10”'])).toEqual(['10"']);
  });

  it('a pool typed STRAIGHT still offers the curly ones', () => {
    expect(restrictStringsToPool(MASTER, ['12"', '14"'])).toEqual(['12“', '14”']);
  });

  it('the fold is quotes-and-trim ONLY — case is NOT folded, on either side', () => {
    expect(restrictStringsToPool(MASTER, ['taroni'])).toEqual([]);
    expect(gateSource()).toMatch(/No trim, no case folding/);
  });
});

describe('the pair is invisible to the mirror checker, so it is pinned here', () => {
  it('the gate really is a separate implementation under a different name', () => {
    const src = gateSource();
    expect(src).toContain('hasRestriction');
    expect(src).not.toContain('restrictStringsToPool');
  });
});
