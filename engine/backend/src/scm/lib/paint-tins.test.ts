import { describe, expect, it } from 'vitest';
import {
  cheapestMixes, paintLitres, readPaintMeasureQuery, readPaintSaveRequest, resolvePaintSave, suggestPaint, tinMaterials,
  type PaintMeasure, type PaintOption,
} from './paint-tins';

const tin = (litres: number, priceSen: number | null) => ({ code: `PNT-${litres}L`, litres, isPriced: priceSen !== null, priceSen });
const paint: PaintOption = { key: 'easywash', name: 'Easywash White', coveragePerLitre: 112, tins: [tin(1, 2600), tin(5, 11000), tin(18, 35200)] };
const wall: PaintMeasure = { need: 540, unit: 'sqft', openings: 40, coats: 2, sparePercent: 5 };
const first = (measure: PaintMeasure, option = paint) => {
  const suggestion = suggestPaint(measure, option, true);
  return suggestion.ok ? suggestion.value : null;
};
const save = (entry: Record<string, unknown>) => readPaintSaveRequest({ isCalculated: true, paints: [{ ...wall, key: 'easywash', tins: null, ...entry }] });

describe('paint tins', () => {
  it('mixes 20 L as one 18L and two 1L', () => {
    expect(first({ ...wall, need: 20, unit: 'L' })?.mixes[0]).toMatchObject({ costSen: 40400, tins: [{ code: 'PNT-1L', count: 2 }, { code: 'PNT-18L', count: 1 }] });
  });

  it('turns 540 sqft less 40 into 9.4 L as two 5L', () => {
    expect(first(wall)).toMatchObject({ litres: 9.4, paintedSqft: 500, mixes: [{ tins: [{ code: 'PNT-5L', count: 2 }], costSen: 22000, moreSen: 0, extraLitres: 0.6 }, {}, {}] });
  });

  it('never suggests less paint than needed for an odd tin size', () => {
    const odd = { ...paint, tins: [tin(0.45, 100), tin(5, 11000)] };
    for (const mix of first({ ...wall, need: 9, unit: 'L' }, odd)?.mixes ?? []) expect(mix.extraLitres).toBeGreaterThanOrEqual(0);
  });

  it('keeps an exact figure when rounding up', () => {
    const litres = paintLitres({ need: 33.6, unit: 'sqft', openings: null, coats: 1, sparePercent: 0 }, 112);
    expect(litres.ok && litres.value.litres).toBe(0.3);
  });

  it('leaves an unpriced tin out and hides costs', () => {
    const option = { ...paint, tins: [tin(1, 2600), tin(18, null)] };
    expect(first({ ...wall, need: 20, unit: 'L' }, option)).toMatchObject({ hasUnpricedTin: true, mixes: [{ tins: [{ code: 'PNT-1L', count: 20 }] }] });
    const hidden = suggestPaint(wall, paint, false);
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

  it('refuses bad requests', () => {
    for (const entry of [{ tins: [] }, { tins: [{ code: 'PNT-1L', count: 1.5 }] }, { tins: [{ code: 'PNT-1L', count: 100001 }] }, { coats: 0 }, { coats: 21 }, { sparePercent: 101 }, { need: -1 }, { need: 1e7 }, { openings: 540 }, { unit: 'm' }, { key: '' }]) {
      expect(save(entry).ok, JSON.stringify(entry)).toBe(false);
    }
    expect(readPaintSaveRequest({ isCalculated: true, paints: Array.from({ length: 51 }, () => ({ ...wall, key: 'easywash', tins: null })) }).ok).toBe(false);
    expect(readPaintMeasureQuery({ need: 'abc', unit: 'sqft', coats: '2', sparePercent: '5' }).ok).toBe(false);
  });

  it('fills the cheapest tins, keeps typed ones and adds up a paint listed twice', () => {
    const request = readPaintSaveRequest({ isCalculated: true, paints: [
      { ...wall, key: 'easywash', tins: null },
      { ...wall, need: null, key: 'easywash', tins: [{ code: 'PNT-5L', count: 1 }] },
    ] });
    const calculation = request.ok ? resolvePaintSave(request.value, [{ ...paint, coveragePerLitre: 112 }]) : request;
    expect(calculation.ok && tinMaterials(calculation.value.paints)).toEqual([{ code: 'PNT-5L', qty: 3 }]);
  });

  it('names the paint it cannot work out', () => {
    const refusal = (entry: Record<string, unknown>, option: PaintOption) => {
      const request = save(entry);
      const resolved = request.ok ? resolvePaintSave(request.value, [option]) : request;
      return resolved.ok ? '' : resolved.message;
    };
    expect(refusal({ need: null }, paint)).toBe('Easywash White: Type the sqft, or type the tins.');
    expect(refusal({}, { ...paint, coveragePerLitre: null })).toContain('no coverage');
    expect(refusal({}, { ...paint, tins: [tin(5, null)] })).toContain('no tin has a supplier price');
    expect(refusal({ tins: [{ code: 'OTHER', count: 1 }] }, paint)).toContain('not sold');
  });
});
