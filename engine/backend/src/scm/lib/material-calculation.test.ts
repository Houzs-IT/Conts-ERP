import { describe, expect, it } from 'vitest';
import { solveFormula, type MaterialCalculation } from '../shared/material-formula';
import { defaultPainting, readCalculationSettings, readDraftQuery, readMaterialCalculation, upgradeFormulas } from './material-calculation';

const materials = [{ id: 'easywash', subCategory: 'PAINT_SEALANT' }, { id: 'nippon', subCategory: 'NIPPON' }];
const settings = defaultPainting(materials);
const [PAINT_FORMULA] = settings.formulas;
const painting: MaterialCalculation = { workSkuId: 'mfg-rn-painting', ...settings };
const withFormula = (changes: Record<string, unknown>) => ({ ...painting, formulas: [{ ...PAINT_FORMULA, ...changes }] });
const refusal = (input: unknown): string => {
  const calculation = readMaterialCalculation(input);
  return calculation.ok ? '' : calculation.message;
};
const amountOf = (text: string, typed: Record<string, number>) => {
  const solved = solveFormula({ measurements: settings.measurements, formula: { ...PAINT_FORMULA, text } }, typed, 112);
  return solved.ok ? solved.amount : solved.message;
};

describe('what is accepted', () => {
  it('takes the default painting settings unchanged', () => {
    expect(PAINT_FORMULA.text).toBe('({Wall} - {Doors and windows}) * {Coats} / {SKU covers}');
    expect(PAINT_FORMULA.materialIds).toEqual(['easywash']);
    expect(readMaterialCalculation(painting)).toEqual({ ok: true, value: painting });
  });

  it('needs a work SKU, an input, a formula and raw materials', () => {
    expect(refusal({ ...painting, workSkuId: '' })).toBe('Pick a work SKU.');
    expect(refusal({ ...painting, measurements: [] })).toBe('Add at least one input.');
    expect(refusal({ ...painting, formulas: [] })).toBe('Add at least one formula.');
    expect(refusal(withFormula({ materialIds: [] }))).toBe('Pick at least one raw material for every formula.');
  });

  it('refuses bad formulas, waste, numbers and repeated names', () => {
    const [wall, openings] = painting.measurements;
    expect(refusal(withFormula({ text: '({Wall}' }))).toBe('Close the bracket with )');
    expect(refusal(withFormula({ text: '{Height}' }))).toBe('{Height} is not one of the inputs. Fix it or take it out.');
    expect(refusal({ ...painting, measurements: [{ ...wall, label: 'Wall {a}' }] })).toBe('Wall {a}: take { and } out of the name.');
    expect(refusal({ ...painting, measurements: [{ ...wall, startsAt: -1 }] })).toContain('Default must be');
    const broken: unknown[] = [
      withFormula({ text: '' }),
      withFormula({ text: '{SKU covers}' }),
      withFormula({ materialIds: ['has space'] }),
      withFormula({ wastePercent: 101 }),
      withFormula({ wastePercent: -1 }),
      withFormula({ wastePercent: 5.12345 }),
      withFormula({ id: 'Bad Id' }),
      { ...painting, formulas: [PAINT_FORMULA, PAINT_FORMULA] },
      { ...painting, measurements: [wall, wall] },
      { ...painting, measurements: [wall, { ...openings, label: 'WALL' }] },
      { ...painting, measurements: [{ ...wall, label: 'sku COVERS' }] },
      { ...painting, measurements: [{ ...wall, startsAt: 1_000_001 }] },
    ];
    for (const input of broken) expect(refusal(input), JSON.stringify(input)).not.toBe('');
  });

  it('takes a formula that covers thousands of raw materials', () => {
    const materialIds = Array.from({ length: 2235 }, (_, position) => `material-${position}`);
    expect(refusal(withFormula({ materialIds }))).toBe('');
    expect(refusal(withFormula({ materialIds: Array.from({ length: 5001 }, (_, position) => `material-${position}`) }))).toContain('up to 5000');
  });

  it('names a raw material picked twice', () => {
    const twice = { ...painting, formulas: [PAINT_FORMULA, { ...PAINT_FORMULA, id: 'other' }] };
    const named = readMaterialCalculation(twice, () => 'Easywash');
    expect(named).toEqual({ ok: false, message: 'Easywash is picked twice. Keep it in one formula.' });
    expect(refusal(withFormula({ materialIds: ['easywash', 'easywash'] }))).toContain('picked twice');
  });

  it('lets an unsaved draft have no raw materials yet', () => {
    const draft = { measurements: settings.measurements, formulas: [{ ...PAINT_FORMULA, materialIds: [] }] };
    expect(readCalculationSettings(draft)).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(JSON.stringify(draft))).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(undefined)).toEqual({ ok: true, value: null });
    expect(readDraftQuery('{oops')).toEqual({ ok: false, message: 'The unsaved settings could not be read.' });
  });
});

describe('solving a formula', () => {
  const typed = { wall: 540, openings: 40, coats: 2 };

  it('follows brackets, then times and divide before plus and minus', () => {
    expect(amountOf(PAINT_FORMULA.text, typed)).toBe(500 * 2 / 112);
    expect(amountOf('{Wall} - {Doors and windows} * {Coats}', typed)).toBe(460);
    expect(amountOf('({Wall} - {Doors and windows}) * {Coats}', typed)).toBe(1000);
  });

  it('refuses dividing by zero', () => {
    expect(amountOf('{Wall} / {Coats}', { wall: 5, coats: 0 })).toBe('Coats cannot be 0.');
  });
});

describe('rows saved in the previous shape', () => {
  const previous = (parts: Array<[string, string]>) => [{ id: 'paint', subCategories: ['PAINT_SEALANT', 'NIPPON'], parts: parts.map(([sign, key]) => ({ sign, key })), wastePercent: 5 }];

  it('keeps the left to right number by adding brackets', () => {
    const [upgraded] = upgradeFormulas(previous([['+', 'wall'], ['-', 'openings'], ['*', 'coats'], ['+', 'wall'], ['/', 'sku_covers']]), settings.measurements, materials);
    expect(upgraded.text).toBe('(({Wall} - {Doors and windows}) * {Coats} + {Wall}) / {SKU covers}');
    expect(upgraded.materialIds).toEqual(['easywash', 'nippon']);
    expect(amountOf(upgraded.text, { wall: 540, openings: 40, coats: 2 })).toBe((500 * 2 + 540) / 112);
  });

  it('keeps new rows and drops any other shape', () => {
    expect(upgradeFormulas(settings.formulas, settings.measurements, [])).toEqual(settings.formulas);
    expect(upgradeFormulas([{ id: 'board', basedOn: 'ceiling_sqft', formula: '{ceiling_sqft} / 24' }], [], materials)).toEqual([]);
    expect(upgradeFormulas(null, [], materials)).toEqual([]);
  });
});
