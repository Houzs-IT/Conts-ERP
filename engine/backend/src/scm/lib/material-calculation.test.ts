import { describe, expect, it } from 'vitest';
import { formulaProblem } from '../shared/material-formula';
import { calculateLine, readLineCalculationRequest, readMaterialCalculation, type LineCalculationRequest, type SavedMaterialCalculation } from './material-calculation';

const CEILING_ID = '00000000-0000-4000-8000-000000000001';
const CEILING: SavedMaterialCalculation = {
  id: CEILING_ID, version: 1, name: 'Plaster ceiling', subCategories: ['PLASTER_CEILING'], startsCalculated: true, totals: [],
  measurements: [{ key: 'ceiling_sqft', label: 'Ceiling area', unit: 'sqft', startsAt: null }],
  formulas: [
    { id: 'board', name: 'Ceiling board', skuCodes: ['BOARD'], basedOn: 'ceiling_sqft', formula: '{ceiling_sqft} / 24', rounding: 'up' },
    { id: 'tee', name: 'Ceiling tee', skuCodes: ['TEE'], basedOn: 'ceiling_sqft', formula: 'roundup({ceiling_sqft} / 24) * 6', rounding: 'up' },
  ],
};
const row = (code: string, ownAmount: number | null = null, handQuantity: number | null = null) => ({ code, ownAmount, handQuantity });
const request = (changes: Partial<LineCalculationRequest> = {}): LineCalculationRequest => ({
  calculationId: CEILING_ID, isCalculated: true, shouldRecalculate: false, typedMeasurements: { ceiling_sqft: 300 }, rows: [row('BOARD'), row('TEE')], ...changes,
});

describe('calculateLine', () => {
  it('works out 13 boards and 78 tees for a 300 sqft ceiling', () => {
    expect(calculateLine(request(), CEILING, null)).toMatchObject({ ok: true, value: { materials: [{ code: 'BOARD', qty: 13 }, { code: 'TEE', qty: 78 }] } });
  });
  it('uses the row own area and lets a hand quantity win', () => {
    expect(calculateLine(request({ rows: [row('BOARD', 200), row('TEE', null, 80)] }), CEILING, null))
      .toMatchObject({ ok: true, value: { materials: [{ code: 'BOARD', qty: 9 }, { code: 'TEE', qty: 80 }] } });
  });
  it('needs only the material and its quantity when not calculated', () => {
    expect(calculateLine(request({ isCalculated: false, typedMeasurements: {}, rows: [row('PAINT', null, 3)] }), CEILING, null))
      .toMatchObject({ ok: true, value: { materials: [{ code: 'PAINT', qty: 3 }] } });
  });
  it('keeps the formula a saved line used until it is recalculated', () => {
    const first = calculateLine(request(), CEILING, null);
    const previous = first.ok ? first.value.calculation : null;
    const changed = { ...CEILING, formulas: CEILING.formulas.map((formula) => ({ ...formula, formula: '{ceiling_sqft} / 32' })) };
    expect(calculateLine(request(), changed, previous)).toMatchObject({ value: { materials: [{ qty: 13 }, { qty: 78 }] } });
    expect(calculateLine(request({ shouldRecalculate: true }), changed, previous)).toMatchObject({ value: { materials: [{ qty: 10 }, { qty: 10 }] } });
  });
  it('saves an unticked line with a part quantity', () => {
    expect(calculateLine(request({ isCalculated: false, rows: [row('BOARD', null, 2.5)] }), CEILING, null)).toMatchObject({ ok: true, value: { materials: [{ qty: 2.5 }] } });
    expect(readLineCalculationRequest({ calculationId: CEILING_ID, isCalculated: false, rows: [] }).ok).toBe(true);
  });
  it('still saves a line after its formulas are deleted or changed in Settings', () => {
    const first = calculateLine(request({ rows: [row('BOARD'), row('GLUE', null, 2.5)] }), CEILING, null);
    const previous = first.ok ? first.value.calculation : null;
    expect(calculateLine(request(previous ? { rows: previous.rows } : {}), null, previous)).toMatchObject({ ok: true, value: { materials: [{ qty: 13 }, { qty: 2.5 }] } });
    expect(calculateLine(request({ shouldRecalculate: true }), null, previous).ok).toBe(false);
    const [board] = CEILING.formulas;
    const changed = { ...CEILING, formulas: [{ ...board, id: 'glue', skuCodes: ['GLUE'] }, { ...board, id: 'nail', skuCodes: ['NAIL'], formula: '{ceiling_sqft} * {nails}' }] };
    expect(calculateLine(request({ rows: [row('GLUE', null, 2.5)] }), changed, previous).ok).toBe(true);
    expect(calculateLine(request({ rows: [row('NAIL')] }), changed, previous)).toEqual({ ok: false, message: 'NAIL: Its measurements changed in Settings. Recalculate this line first.' });
  });
  it('names the raw material that has no quantity', () => {
    expect(calculateLine(request({ typedMeasurements: {} }), CEILING, null)).toEqual({ ok: false, message: 'BOARD: Type the ceiling area.' });
    expect(calculateLine(request({ rows: [row('GLUE')] }), CEILING, null)).toEqual({ ok: false, message: 'GLUE: Type the order quantity.' });
  });
});

describe('what is accepted', () => {
  it('takes good settings and refuses one raw material with two formulas', () => {
    expect(readMaterialCalculation(CEILING).ok).toBe(true);
    const clash = { ...CEILING, formulas: CEILING.formulas.map((formula) => ({ ...formula, skuCodes: ['BOARD'] })) };
    expect(readMaterialCalculation(clash)).toEqual({ ok: false, message: 'BOARD has two formulas. Keep one.' });
  });
  it('refuses a formula that leaves out the measurement it is based on', () => {
    const [board] = CEILING.formulas;
    expect(readMaterialCalculation({ ...CEILING, formulas: [{ ...board, formula: '10 / 4' }] })).toEqual({ ok: false, message: 'Ceiling board: use the measurement it is based on in the formula.' });
  });
  it('refuses broken formulas, code and unknown names', () => {
    for (const broken of ['', 'roundup 5', '{nope} / 2', '5 +', '(5', '5 5', '5)', 'alert(1)', '1.2.3']) expect(formulaProblem(broken, ['ceiling_sqft'])).not.toBeNull();
    expect(formulaProblem('ROUNDUP({ceiling_sqft} × 2) / 3', ['ceiling_sqft'])).toBeNull();
  });
  it('refuses the same raw material twice on a line', () => {
    expect(readLineCalculationRequest(request({ rows: [row('BOARD'), row('BOARD')] }))).toEqual({ ok: false, message: 'BOARD is listed twice.' });
  });
});
