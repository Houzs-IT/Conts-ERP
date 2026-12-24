import { describe, expect, it } from 'vitest';
import { missingVariantAxes, missingConfirmVariantAxes } from './so-variant-rule';
import { adjustmentIncreaseErrors } from './inventory-adjustment';

const keys = (axes: Array<{ key: string }>) => axes.map((a) => a.key).sort();

const DIVANLESS = [
  'HOK-ADJUSTABLE (Q)',
  'NB-(S+S)',
  'NB-(SS+S)',
  'HOK-DOUBLE DECKER (S)',
  'NB-DDB (S)',
];

describe('DIVAN ONLY — no mattress, so no Gap (owner 2026-08-09)', () => {
  it('is not asked for a Gap, but is still asked for the rest', () => {
    const miss = keys(missingVariantAxes('bedframe', null, 'HOK-DIVAN ONLY (K)'));
    expect(miss).not.toContain('gap');
    expect(miss).toEqual(['divanHeight', 'fabricCode', 'legHeight']);
  });

  it('holds for every DIVAN ONLY variant, matched on the code not a list', () => {
    for (const code of ['HOK-DIVAN ONLY (K)', 'NB-DIVAN ONLY (S)', 'divan only (q)']) {
      expect(keys(missingVariantAxes('bedframe', null, code))).not.toContain('gap');
    }
  });

  it('a normal bedframe IS still asked for the Gap', () => {
    expect(keys(missingVariantAxes('bedframe', null, 'Y103-(Q)'))).toContain('gap');
  });
});

describe('no divan base at all — adjustable / pull-out / bunk (owner 2026-08-10)', () => {
  it('is asked for the fabric and nothing else', () => {
    for (const code of DIVANLESS) {
      expect(keys(missingVariantAxes('bedframe', null, code))).toEqual(['fabricCode']);
    }
  });
});

describe('the exemption reaches the CONFIRM rule, not just the full one', () => {
  it('missingConfirmVariantAxes honours it too', () => {
    expect(keys(missingConfirmVariantAxes('bedframe', null, 'HOK-DIVAN ONLY (K)'))).not.toContain('gap');
    expect(keys(missingConfirmVariantAxes('bedframe', null, 'HOK-ADJUSTABLE (Q)'))).toEqual(['fabricCode']);
  });
});

describe('the stock-adjustment gate honours the same exemptions', () => {
  const complete = { divanHeight: '5"', legHeight: '6"', gap: '2"', fabricCode: 'BO315-22' };

  it('a DIVAN ONLY increase is not blocked for a missing Gap', () => {
    const errs = adjustmentIncreaseErrors(
      'bedframe',
      { divanHeight: '5"', legHeight: '6"', fabricCode: 'BO315-22' },
      null,
      'HOK-DIVAN ONLY (K)',
    );
    expect(errs).toEqual([]);
  });

  it('an adjustable bed needs only its fabric', () => {
    expect(adjustmentIncreaseErrors('bedframe', { fabricCode: 'BO315-22' }, null, 'HOK-ADJUSTABLE (Q)')).toEqual([]);
  });

  it('a normal bedframe missing its Gap IS still blocked, naming the field', () => {
    const errs = adjustmentIncreaseErrors(
      'bedframe',
      { divanHeight: '5"', legHeight: '6"', fabricCode: 'BO315-22' },
      null,
      'Y103-(Q)',
    );
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('Gap');
  });

  it('a complete bedframe passes, and sofa still needs its batch number', () => {
    expect(adjustmentIncreaseErrors('bedframe', complete, null, 'Y103-(Q)')).toEqual([]);
    const sofa = adjustmentIncreaseErrors('sofa', { seatHeight: '28', fabricCode: 'PC151-01' }, null, '9028-1A(LHF)');
    expect(sofa).toHaveLength(1);
    expect(sofa[0]).toContain('Batch Number');
  });

  it('a null item code exempts nothing — the safe direction', () => {
    expect(keys(missingVariantAxes('bedframe', null, null))).toEqual(['divanHeight', 'fabricCode', 'gap', 'legHeight']);
  });
});
