import { describe, expect, it } from 'vitest';
import { DEFAULT_PAINTING, solveFormula, type FormulaPart, type MaterialCalculation } from '../shared/material-formula';
import { readCalculationSettings, readDraftQuery, readMaterialCalculation } from './material-calculation';

const [PAINT_FORMULA] = DEFAULT_PAINTING.formulas;
const settings = { measurements: DEFAULT_PAINTING.measurements, formula: PAINT_FORMULA };
const withFormula = (changes: Record<string, unknown>) => ({ ...DEFAULT_PAINTING, formulas: [{ ...PAINT_FORMULA, ...changes }] });
const refusal = (input: unknown): string => {
  const calculation = readMaterialCalculation(input);
  return calculation.ok ? '' : calculation.message;
};

describe('what is accepted', () => {
  it('takes the default painting settings unchanged', () => {
    expect(readMaterialCalculation(DEFAULT_PAINTING)).toEqual({ ok: true, value: DEFAULT_PAINTING });
  });

  it('needs a number, a formula and raw materials', () => {
    expect(refusal({ ...DEFAULT_PAINTING, measurements: [] })).toBe('Add at least one number that staff type.');
    expect(refusal({ ...DEFAULT_PAINTING, formulas: [] })).toBe('Add at least one formula.');
    expect(refusal({ ...DEFAULT_PAINTING, subCategories: [] })).toBe('Pick at least one work sub-category.');
    expect(refusal(withFormula({ subCategories: [] }))).toBe('Pick at least one raw material sub-category for every formula.');
  });

  it('refuses bad parts, waste, numbers and repeated names', () => {
    const [wall, openings] = DEFAULT_PAINTING.measurements;
    const broken: unknown[] = [
      withFormula({ parts: [] }),
      withFormula({ parts: [{ sign: '-', key: 'wall' }] }),
      withFormula({ parts: [{ sign: '^', key: 'wall' }] }),
      withFormula({ parts: [{ sign: '+', key: 'gone' }] }),
      withFormula({ parts: [{ sign: '+', key: 'sku_covers' }] }),
      withFormula({ wastePercent: 101 }),
      withFormula({ wastePercent: -1 }),
      withFormula({ id: 'Bad Id' }),
      { ...DEFAULT_PAINTING, formulas: [PAINT_FORMULA, PAINT_FORMULA] },
      { ...DEFAULT_PAINTING, measurements: [wall, wall] },
      { ...DEFAULT_PAINTING, measurements: [wall, { ...openings, label: 'WALL' }] },
      { ...DEFAULT_PAINTING, measurements: [{ ...wall, label: 'SKU covers' }] },
      { ...DEFAULT_PAINTING, measurements: [{ ...wall, startsAt: -1 }] },
      { ...DEFAULT_PAINTING, measurements: [{ ...wall, startsAt: 1_000_001 }] },
      { ...DEFAULT_PAINTING, measurements: [{ ...wall, startsAt: 0.12345 }] },
      withFormula({ wastePercent: 5.12345 }),
      { ...DEFAULT_PAINTING, name: ' ' },
    ];
    for (const input of broken) expect(refusal(input), JSON.stringify(input)).not.toBe('');
  });

  it('lets one formula own several sub-categories but no sub-category sit in two formulas', () => {
    const shared = { ...PAINT_FORMULA, subCategories: ['PAINT_SEALANT', 'PRIMER'] };
    const other = { ...PAINT_FORMULA, id: 'other', subCategories: ['NIPPON'] };
    expect(refusal({ ...DEFAULT_PAINTING, formulas: [shared, other] })).toBe('');
    const repeated = { ...DEFAULT_PAINTING, formulas: [shared, { ...other, subCategories: ['PRIMER'] }] };
    const message = 'The raw material sub-category PRIMER is in two formulas. Keep it in one.';
    expect(refusal(repeated)).toBe(message);
    expect(readDraftQuery(JSON.stringify(repeated))).toEqual({ ok: false, message });
    expect(readDraftQuery(JSON.stringify({ ...DEFAULT_PAINTING, formulas: [] }))).toEqual({ ok: false, message: 'Add at least one formula.' });
  });

  it('lets an unsaved draft have no raw materials yet', () => {
    const draft = { measurements: DEFAULT_PAINTING.measurements, formulas: [{ ...PAINT_FORMULA, subCategories: [] }] };
    expect(readCalculationSettings(draft)).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(JSON.stringify(draft))).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(undefined)).toEqual({ ok: true, value: null });
    expect(readDraftQuery('{oops')).toEqual({ ok: false, message: 'The unsaved settings could not be read.' });
  });
});

describe('solving a formula', () => {
  const typed = { wall: 540, openings: 40, coats: 2 };

  it('works left to right and adds the waste', () => {
    expect(solveFormula(settings, typed, 112, 5)).toMatchObject({ ok: true, beforeWaste: 500 * 2 / 112, amount: 500 * 2 / 112 * 1.05 });
    expect(solveFormula(settings, typed, 112)).toMatchObject({ amount: 500 * 2 / 112 });
  });

  it('refuses dividing by zero', () => {
    const parts: FormulaPart[] = [{ sign: '+', key: 'wall' }, { sign: '/', key: 'coats' }];
    const calculation: MaterialCalculation['formulas'][number] = { ...PAINT_FORMULA, parts };
    expect(solveFormula({ ...settings, formula: calculation }, { wall: 5, coats: 0 }, 112)).toEqual({ ok: false, message: 'Coats cannot be 0.' });
    expect(solveFormula(settings, typed, 0).ok).toBe(false);
  });
});
