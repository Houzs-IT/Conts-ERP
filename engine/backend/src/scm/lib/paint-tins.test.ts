import { describe, expect, it } from 'vitest';
import { DEFAULT_PAINTING } from '../shared/material-formula';
import {
  cheapestMixes, formulaIdFor, paintLitres, readPaintCalculation, readPaintMeasureQuery, readPaintSaveRequest, resolvePaintSave, splitLineTins, suggestPaint, tinMaterials,
  withoutPaintPrices, type PaintMeasure, type PaintOption,
} from './paint-tins';

const [paintFormula] = DEFAULT_PAINTING.formulas;
const settings = { measurements: DEFAULT_PAINTING.measurements, formulas: DEFAULT_PAINTING.formulas };
const tin = (litres: number, priceSen: number | null) => ({ code: `PNT-${litres}L`, litres, isPriced: priceSen !== null, priceSen });
const paint: PaintOption = { key: 'easywash', name: 'Easywash White', formulaId: 'paint', coveragePerLitre: 112, tins: [tin(1, 2600), tin(5, 11000), tin(18, 35200)] };
const wall: PaintMeasure = { unit: 'sqft', litres: null, numbers: { wall: 540, openings: 40, coats: 2 }, sparePercent: 5 };
const litresTyped = (litres: number | null): PaintMeasure => ({ unit: 'L', litres, numbers: {}, sparePercent: 5 });
const first = (measure: PaintMeasure, option = paint) => {
  const suggestion = suggestPaint(measure, settings, option, true);
  return suggestion.ok ? suggestion.value : null;
};
const save = (entry: Record<string, unknown>) => readPaintSaveRequest({ isCalculated: true, paints: [{ ...wall, key: 'easywash', tins: null, ...entry }] });

describe('paint tins', () => {
  it('mixes 20 L as one 18L and two 1L', () => {
    expect(first(litresTyped(20))?.mixes[0]).toMatchObject({ costSen: 40400, tins: [{ code: 'PNT-1L', count: 2 }, { code: 'PNT-18L', count: 1 }] });
  });

  it('turns 540 sqft less 40 into 9.4 L as two 5L', () => {
    expect(first(wall)).toMatchObject({ litres: 9.4, exactLitres: 500 * 2 / 112 * 1.05, beforeWasteLitres: 500 * 2 / 112, mixes: [{ tins: [{ code: 'PNT-5L', count: 2 }], costSen: 22000, moreSen: 0, extraLitres: 0.6 }, {}, {}] });
  });

  it('adds no waste when none is typed', () => {
    expect(first({ ...wall, sparePercent: 0 })).toMatchObject({ litres: 9, exactLitres: 500 * 2 / 112 });
  });

  it('never suggests less paint than needed for an odd tin size', () => {
    const odd = { ...paint, tins: [tin(0.45, 100), tin(5, 11000)] };
    for (const mix of first(litresTyped(9), odd)?.mixes ?? []) expect(mix.extraLitres).toBeGreaterThanOrEqual(0);
  });

  it('keeps an exact figure when rounding up', () => {
    const litres = paintLitres({ ...wall, numbers: { wall: 33.6, coats: 1 }, sparePercent: 0 }, { measurements: settings.measurements, formula: paintFormula }, 112);
    expect(litres.ok && litres.value.litres).toBe(0.3);
  });

  it('leaves an unpriced tin out and hides costs', () => {
    const option = { ...paint, tins: [tin(1, 2600), tin(18, null)] };
    expect(first(litresTyped(20), option)).toMatchObject({ hasUnpricedTin: true, mixes: [{ tins: [{ code: 'PNT-1L', count: 20 }] }] });
    const hidden = suggestPaint(wall, settings, paint, false);
    expect(hidden.ok && hidden.value.mixes[0]).toMatchObject({ costSen: null, moreSen: null });
  });

  it('matches a brute force search on small random cases', () => {
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 200; round += 1) {
      const sizes = [1, 2 + random(4), 7 + random(12)].map((litres) => ({ litres, priceSen: 100 + random(5000) }));
      const need = (1 + random(400)) / 10;
      let cheapest = Infinity;
      for (let small = 0; small <= 40; small += 1) {
        for (let middle = 0; middle <= Math.ceil(need / sizes[1].litres); middle += 1) {
          for (let large = 0; large <= Math.ceil(need / sizes[2].litres); large += 1) {
            const counts = [small, middle, large];
            if (counts.reduce((sum, count, index) => sum + count * sizes[index].litres, 0) < need) continue;
            cheapest = Math.min(cheapest, counts.reduce((sum, count, index) => sum + count * sizes[index].priceSen, 0));
          }
        }
      }
      const [mix] = cheapestMixes(need, sizes);
      expect(mix.reduce((sum, count, index) => sum + count * sizes[index].priceSen, 0)).toBe(cheapest);
    }
  });

  it('takes typed litres as they are', () => {
    expect(first(litresTyped(20))).toMatchObject({ litres: 20, exactLitres: 20, beforeWasteLitres: null });
    expect(first(litresTyped(0))).toBeNull();
  });

  it('refuses bad requests', () => {
    const entries = [
      { tins: [] }, { tins: [{ code: 'PNT-1L', count: 1.5 }] }, { tins: [{ code: 'PNT-1L', count: 100001 }] }, { sparePercent: 101 }, { litres: -1 }, { litres: 1001 },
      { numbers: null }, { numbers: { wall: -1 } }, { numbers: { wall: 1e7 } }, { numbers: { 'Bad key': 1 } }, { unit: 'm' }, { key: '' },
    ];
    for (const entry of entries) expect(save(entry).ok, JSON.stringify(entry)).toBe(false);
    expect(readPaintSaveRequest({ isCalculated: true, paints: Array.from({ length: 51 }, () => ({ ...wall, key: 'easywash', tins: null })) }).ok).toBe(false);
    expect(readPaintMeasureQuery('{oops').ok).toBe(false);
    expect(readPaintMeasureQuery(undefined).ok).toBe(false);
    expect(readPaintMeasureQuery(JSON.stringify(wall))).toEqual({ ok: true, value: wall });
  });

  it('fills the cheapest tins, keeps typed ones and adds up a paint listed twice', () => {
    const request = readPaintSaveRequest({ isCalculated: true, paints: [
      { ...wall, key: 'easywash', tins: null },
      { ...wall, numbers: {}, key: 'easywash', tins: [{ code: 'PNT-5L', count: 1 }] },
    ] });
    const calculation = request.ok ? resolvePaintSave(request.value, [paint], settings) : request;
    expect(calculation.ok && tinMaterials(calculation.value.paints)).toEqual([{ code: 'PNT-5L', qty: 3 }]);
  });

  it('names the paint it cannot work out', () => {
    const refusal = (entry: Record<string, unknown>, option: PaintOption) => {
      const request = save(entry);
      const resolved = request.ok ? resolvePaintSave(request.value, [option], settings) : request;
      return resolved.ok ? '' : resolved.message;
    };
    expect(refusal({ numbers: { openings: 40 } }, paint)).toBe('Easywash White: Type the numbers, or type the tins.');
    expect(refusal({ unit: 'L', litres: null }, paint)).toBe('Easywash White: Type the litres, or type the tins.');
    expect(refusal({}, { ...paint, coveragePerLitre: null })).toContain('no cover number');
    expect(refusal({}, { ...paint, tins: [tin(5, null)] })).toContain('no tin has a supplier price');
    expect(refusal({ tins: [{ code: 'OTHER', count: 1 }] }, paint)).toContain('not sold');
  });

  it('reads a line saved before the Calculation tab', () => {
    const older = { key: 'easywash', tins: [{ code: 'PNT-5L', count: 2 }], openings: 40, coats: 2, sparePercent: 5 };
    const saved = readPaintCalculation({ kind: 'paint', isCalculated: true, paints: [{ ...older, need: 540, unit: 'sqft' }, { ...older, need: 9, unit: 'L' }] });
    expect(saved?.paints).toEqual([
      { ...wall, key: 'easywash', tins: older.tins },
      { ...litresTyped(9), key: 'easywash', tins: older.tins },
    ]);
    expect(readPaintCalculation(saved)).toEqual(saved);
    expect(readPaintCalculation({ calculationId: 'x', rows: [] })).toBeNull();
  });

  it('keeps tins of a SKU that is no longer offered', () => {
    const materials = [
      { code: 'PNT-5L', name: 'Easywash 5L', qty: 2 }, { code: 'SEALER-5L', name: 'Sealer 5L', qty: 1 },
      { code: 'DROPPED', name: null, qty: 3 }, { code: 'BRUSH', name: 'Brush', qty: 4 },
    ];
    const calculation = { kind: 'paint' as const, isCalculated: true, paints: [{ ...wall, key: 'gone', tins: [{ code: 'DROPPED', count: 3 }] }] };
    const split = splitLineTins({ materials, calculation, catalog: [paint], tinSizedCodes: new Set(['SEALER-5L']), settings: { ...settings, formulas: [{ ...paintFormula, wastePercent: 5 }] } });
    expect(split.paints).toEqual([{ key: 'easywash', unit: 'sqft', litres: null, numbers: {}, sparePercent: 5, tins: [{ code: 'PNT-5L', count: 2 }] }]);
    expect(split.unlistedTins).toEqual([{ code: 'SEALER-5L', name: 'Sealer 5L', count: 1 }, { code: 'DROPPED', name: 'DROPPED', count: 3 }]);
  });

  const twoFormulas = {
    ...settings,
    formulas: [
      { ...paintFormula, subCategories: ['PAINT_SEALANT', 'PRIMER'], wastePercent: 5 },
      { id: 'nippon', subCategories: ['NIPPON'], parts: [{ sign: '+' as const, key: 'openings' }, { sign: '/' as const, key: 'coats' }], wastePercent: 10 },
    ],
  };
  const nippon: PaintOption = { key: 'nippon-one', name: 'Nippon One', formulaId: 'nippon', coveragePerLitre: null, tins: [tin(1, 2600), tin(5, 11000), tin(18, 35200)].map((size) => ({ ...size, code: `NIP-${size.litres}L` })) };

  it('works out each paint of one save with the formula and waste of its own', () => {
    const request = readPaintSaveRequest({ isCalculated: true, paints: [
      { ...wall, key: 'easywash', tins: null },
      { ...wall, key: 'nippon-one', sparePercent: 10, tins: null },
    ] });
    const resolved = request.ok ? resolvePaintSave(request.value, [paint, nippon], twoFormulas) : request;
    expect(resolved.ok && tinMaterials(resolved.value.paints)).toEqual([{ code: 'PNT-5L', qty: 2 }, { code: 'NIP-1L', qty: 4 }, { code: 'NIP-18L', qty: 1 }]);
    const suggestion = suggestPaint({ ...wall, sparePercent: 10 }, twoFormulas, nippon, true);
    expect(suggestion.ok && suggestion.value.litres).toBe(22);
    const unwasted = suggestPaint({ ...wall, sparePercent: 0 }, twoFormulas, nippon, true);
    expect(unwasted.ok && unwasted.value.litres).toBe(20);
  });

  it('shares one formula across its sub-categories', () => {
    expect(['PAINT_SEALANT', 'PRIMER', 'NIPPON'].map((subCategory) => formulaIdFor(twoFormulas.formulas, subCategory))).toEqual(['paint', 'paint', 'nippon']);
  });

  it('starts a paint read from materials at the waste of its own formula', () => {
    const materials = [{ code: 'PNT-5L', name: 'Easywash 5L', qty: 1 }, { code: 'NIP-5L', name: 'Nippon 5L', qty: 1 }];
    const split = splitLineTins({ materials, calculation: undefined, catalog: [paint, nippon], tinSizedCodes: new Set(), settings: twoFormulas });
    expect(split.paints.map(({ key, sparePercent }) => [key, sparePercent])).toEqual([['easywash', 5], ['nippon-one', 10]]);
  });

  it('gives no prices to someone who cannot see costs', () => {
    const hidden = withoutPaintPrices({ paints: [paint], pieces: [{ code: 'ROLL', name: 'Roll', subCategory: 'BOARD', covers: 50, coversUnit: 'sqft', priceSen: 6500 }] });
    expect(hidden.paints[0].tins.map(({ priceSen }) => priceSen)).toEqual([null, null, null]);
    expect(hidden.pieces[0].priceSen).toBeNull();
  });
});
