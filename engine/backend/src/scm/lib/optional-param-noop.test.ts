import { describe, expect, it } from 'vitest';
import { findServiceLineCodes } from './service-line-guard';
import { resolveCandidateDoIds } from './do-line-remaining';

function fakeSb(rowsByTable: Record<string, Array<Record<string, unknown>>>, seen: { companyId?: unknown }) {
  class Q {
    rows: Array<Record<string, unknown>>;
    constructor(rows: Array<Record<string, unknown>>) { this.rows = [...rows]; }
    select() { return this; }
    in(col: string, vals: unknown[]) {
      this.rows = this.rows.filter((r) => vals.includes(r[col]));
      return this;
    }
    eq(col: string, val: unknown) {
      if (col === 'company_id') seen.companyId = val;
      this.rows = this.rows.filter((r) => r[col] === val);
      return this;
    }
    then<T>(onFulfilled: (v: { data: Array<Record<string, unknown>>; error: null }) => T) {
      return Promise.resolve({ data: this.rows, error: null }).then(onFulfilled);
    }
  }
  return { from: (t: string) => new Q(rowsByTable[t] ?? []) };
}

describe('findServiceLineCodes — the company is what decides, so it cannot be omitted', () => {
  const catalog = {
    mfg_products: [
      { code: 'LIFT-CHARGE', category: 'SERVICE', company_id: 1 },
      { code: 'LIFT-CHARGE', category: 'BEDFRAME', company_id: 2 },
    ],
  };
  const line = [{ itemCode: 'LIFT-CHARGE', itemGroup: 'bedframe' }];

  it('company 1 sees a SERVICE line and refuses the return', async () => {
    const seen: { companyId?: unknown } = {};
    expect(await findServiceLineCodes(fakeSb(catalog, seen), line, 1)).toEqual({ ok: true, codes: ['LIFT-CHARGE'] });
    expect(seen.companyId).toBe(1);
  });

  it('company 2 sees returnable goods and allows it — the SAME payload, the other answer', async () => {
    const seen: { companyId?: unknown } = {};
    expect(await findServiceLineCodes(fakeSb(catalog, seen), line, 2)).toEqual({ ok: true, codes: [] });
    expect(seen.companyId).toBe(2);
  });

  it('so an omitted company is a COMPILE error, not a coin toss', () => {
    // Never invoked — the point is that it does not compile. Make companyId
    // optional again and the directive below goes unused (TS2578).
    // @ts-expect-error
    const omitted = () => findServiceLineCodes(fakeSb(catalog, {}), line);
    expect(omitted).toBeInstanceOf(Function);
  });
});

describe('resolveCandidateDoIds — a leak guard a caller can omit is only a default', () => {
  it('omitting the company is a COMPILE error', () => {
    // Without an explicit company this picker enumerates EVERY company's
    // delivery orders and cascades that id set into the header + line reads.
    // Never invoked; the assertion is that the call does not compile.
    // @ts-expect-error
    const omitted = () => resolveCandidateDoIds({} as never, undefined);
    expect(omitted).toBeInstanceOf(Function);
  });
});
