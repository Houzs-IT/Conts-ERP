import { describe, expect, it } from 'vitest';
import { formulaFinder, solveFormula, type MaterialCalculation } from '../shared/material-formula';
import { defaultPainting, readCalculationSettings, readDraftCalculation, readDraftQuery, readMaterialCalculation, upgradeFormulas, withCoverageInput, withoutClaimed } from './material-calculation';

const settings = defaultPainting();
const [PAINT_FORMULA] = settings.formulas;
const painting: MaterialCalculation = { workSkuId: 'mfg-rn-painting', ...settings };
const withFormula = (changes: Record<string, unknown>) => ({ ...painting, formulas: [{ ...PAINT_FORMULA, ...changes }] });
const refusal = (input: unknown): string => {
  const calculation = readMaterialCalculation(input);
  return calculation.ok ? '' : calculation.message;
};
const amountOf = (text: string, typed: Record<string, number>) => {
  const solved = solveFormula({ measurements: settings.measurements, formula: { ...PAINT_FORMULA, text } }, { ...typed, coverage: 112 });
  return solved.ok ? solved.amount : solved.message;
};

describe('what is accepted', () => {
  it('takes the default painting settings unchanged', () => {
    expect(PAINT_FORMULA.text).toBe('({Wall} - {Doors and windows}) * {Coats} / {Coverage}');
    expect(PAINT_FORMULA.subCategories).toEqual(['PAINT_SEALANT']);
    expect(readMaterialCalculation(painting)).toEqual({ ok: true, value: painting });
  });

  it('needs a work SKU, an input, a formula and raw materials', () => {
    expect(refusal({ ...painting, workSkuId: '' })).toBe('Pick a work SKU.');
    expect(refusal({ ...painting, measurements: [] })).toBe('Add at least one input.');
    expect(refusal({ ...painting, formulas: [] })).toBe('Add at least one formula.');
    expect(refusal(withFormula({ subCategories: [] }))).toBe('Pick at least one raw material.');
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
      withFormula({ subCategories: ['NIPPON', 'NIPPON'] }),
      { ...painting, formulas: [PAINT_FORMULA, { ...PAINT_FORMULA, id: 'other' }] },
      withFormula({ wastePercent: 101 }),
      withFormula({ wastePercent: -1 }),
      withFormula({ wastePercent: 5.12345 }),
      withFormula({ id: 'Bad Id' }),
      { ...painting, formulas: [PAINT_FORMULA, PAINT_FORMULA] },
      { ...painting, measurements: [wall, wall] },
      { ...painting, measurements: [wall, { ...openings, label: 'WALL' }] },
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
    const twice = withFormula({ materialIds: ['easywash', 'easywash'] });
    const named = readMaterialCalculation(twice, () => 'Easywash');
    expect(named).toEqual({ ok: false, message: 'Easywash is picked twice. Keep it in one formula.' });
    expect(refusal(withFormula({ materialIds: ['easywash', 'easywash'] }))).toContain('picked twice');
  });

  it('lets an unsaved draft have no raw materials yet', () => {
    const draft = { measurements: settings.measurements, formulas: [{ ...PAINT_FORMULA, subCategories: [] }] };
    expect(readCalculationSettings(draft)).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(JSON.stringify(draft))).toEqual({ ok: true, value: draft });
    expect(readDraftQuery(undefined)).toEqual({ ok: true, value: null });
    expect(readDraftQuery('{oops')).toEqual({ ok: false, message: 'The unsaved settings could not be read.' });
  });
});

describe('a draft', () => {
  it('keeps an unfinished calculation and stays marked when read back', () => {
    const unfinished = { workSkuId: 'mfg-hacking', measurements: [{ key: 'n_1', label: '', unit: '', startsAt: null }], formulas: [{ ...PAINT_FORMULA, text: '({Wall', subCategories: ['NIPPON'], isDraft: true }] };
    expect(readDraftCalculation(unfinished)).toEqual({ ok: true, value: unfinished });
    expect(upgradeFormulas(unfinished.formulas, [])[0].isDraft).toBe(true);
    expect(readDraftCalculation({ ...unfinished, workSkuId: '' })).toEqual({ ok: false, message: 'Pick a work SKU.' });
  });

  it('is no longer marked once saved in full', () => {
    const saved = readMaterialCalculation(withFormula({ isDraft: true }));
    expect(saved.ok && saved.value.formulas[0]).toEqual(PAINT_FORMULA);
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
    const formulas = upgradeFormulas(previous([['+', 'wall'], ['-', 'openings'], ['*', 'coats'], ['+', 'wall'], ['/', 'sku_covers']]), settings.measurements);
    const [upgraded] = withCoverageInput({ measurements: settings.measurements, formulas }).formulas;
    expect(upgraded.text).toBe('(({Wall} - {Doors and windows}) * {Coats} + {Wall}) / {Coverage}');
    expect(upgraded.subCategories).toEqual(['PAINT_SEALANT', 'NIPPON']);
    expect(amountOf(upgraded.text, { wall: 540, openings: 40, coats: 2 })).toBe((500 * 2 + 540) / 112);
  });

  it('gives a formula that used SKU covers a Coverage input', () => {
    const older = { measurements: settings.measurements.filter(({ key }) => key !== 'coverage'), formulas: [{ ...PAINT_FORMULA, text: '{Wall} / { sku Covers }' }] };
    const changed = withCoverageInput(older);
    expect(changed.measurements).toEqual(settings.measurements);
    expect(changed.formulas[0].text).toBe('{Wall} / {Coverage}');
    expect(withCoverageInput(changed)).toEqual(changed);
    const spread = [...older.measurements, { key: 'n_1', label: 'coverage', unit: '', startsAt: 100 }];
    expect(withCoverageInput({ ...older, measurements: spread })).toMatchObject({ measurements: spread, formulas: [{ text: '{Wall} / {coverage}' }] });
  });

  it('keeps new rows and drops any other shape', () => {
    expect(upgradeFormulas(settings.formulas, settings.measurements)).toEqual(settings.formulas);
    expect(upgradeFormulas([{ id: 'board', basedOn: 'ceiling_sqft', formula: '{ceiling_sqft} / 24' }], [])).toEqual([]);
    expect(upgradeFormulas(null, [])).toEqual([]);
  });
});

describe('which formula a raw material uses', () => {
  const brands = { ...PAINT_FORMULA, id: 'brands', subCategories: ['NIPPON', 'JOTUN'] };
  const single = { ...PAINT_FORMULA, id: 'single', subCategories: [], materialIds: ['nippon-sealer'] };

  it('takes a SKU picked by itself before its sub-category', () => {
    const find = formulaFinder([brands, single]);
    expect(find('nippon-white', 'NIPPON')?.id).toBe('brands');
    expect(find('nippon-sealer', 'NIPPON')?.id).toBe('single');
    expect(find('dulux-white', 'DULUX')).toBeUndefined();
  });

  it('takes what another formula claims out of this one', () => {
    expect(withoutClaimed(brands, { ...single, subCategories: ['NIPPON'] }).subCategories).toEqual(['JOTUN']);
    expect(withoutClaimed(single, single).materialIds).toEqual([]);
  });
});
