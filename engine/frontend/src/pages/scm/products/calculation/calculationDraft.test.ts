import { describe, expect, test } from 'vitest';
import { DEFAULT_PAINTING, type SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import {
  UNSAVED_PAINTING_KEY, findProblems, hasChanges, listSelections, openListed, openNewSelection,
  describeConflict, nextFormula, openSelection, pickShownProblems, previewGroups, readStartsAt, readWaste, settingsToTry, toCalculation, toDraft,
  withMeasurements, type SelectionDraft,
} from './calculationDraft';
import { answerPieces } from './pieceAnswer';
import { adjustPreviewLine, describeShownMaterials, pickStartingPaint } from './previewLine';
import { parseTypedAmount } from './typedAmount';
import { withSavedCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import { newPaintRow } from '../../paint/paintLineDraft';
import type { PaintCatalog, PaintOption } from '../../paint/paintLineTypes';

const painting = (): SelectionDraft => toDraft(DEFAULT_PAINTING);
const ceiling: SavedMaterialCalculation = { ...DEFAULT_PAINTING, id: 'c1', version: 3, name: 'Ceiling', subCategories: ['PLASTER_CEILING'] };

describe('typed amounts', () => {
  test('reads grouped thousands and refuses a comma decimal', () => {
    expect(parseTypedAmount('1,000')).toEqual({ amount: 1000, message: '' });
    expect(parseTypedAmount('2,5').message).toBe('Use a full stop for decimals, like 2.5.');
  });
});

describe('calculation drafts', () => {
  test('a saved calculation comes back unchanged', () => {
    expect(toCalculation(painting())).toEqual(DEFAULT_PAINTING);
  });

  test('new keys are accepted by the server and survive a rename', () => {
    const { draft } = openNewSelection('FLOORING');
    const renamed = { ...draft, measurements: draft.measurements.map((number) => ({ ...number, label: 'Floor' })) };
    expect(toCalculation(renamed).measurements[0].key).toBe(draft.measurements[0].key);
    expect([draft.measurements[0].key, draft.formulas[0].id].every((key) => /^[a-z][a-z0-9_]{0,39}$/.test(key))).toBe(true);
  });

  test('painting is listed first until one is saved for it', () => {
    expect(listSelections([ceiling], null).map(({ selectionKey }) => selectionKey)).toEqual([UNSAVED_PAINTING_KEY, 'c1']);
    expect(openListed([ceiling]).saved).toBeNull();
    const savedPainting = { ...ceiling, id: 'p1', subCategories: ['PAINTING'] };
    expect(listSelections([savedPainting], null).map(({ selectionKey }) => selectionKey)).toEqual(['p1']);
    expect(openListed([savedPainting]).saved).toEqual({ id: 'p1', version: 3 });
  });

  test('is changed only while it differs from how it was opened', () => {
    const opened = openListed([ceiling], 'c1');
    expect(hasChanges(opened)).toBe(false);
    expect(hasChanges({ ...opened, draft: { ...opened.draft, name: 'Ceiling board' } })).toBe(true);
    expect(hasChanges({ ...opened, draft: { ...opened.draft, name: 'Ceiling' } })).toBe(false);
  });
});

describe('problems', () => {
  test('the default painting has none', () => {
    expect(findProblems(painting(), [])).toEqual({});
  });

  test('refuses a sub-category another selection uses', () => {
    expect(findProblems(painting(), [painting()]).shows).toBe('Painting already uses this. Pick another one.');
  });

  test('a removed number blocks saving and the preview', () => {
    const draft = { ...painting(), measurements: painting().measurements.slice(1) };
    expect(findProblems(draft, [])['parts:paint']).toContain('removed');
    expect(settingsToTry(draft, draft.formulas)).toBeNull();
  });

  test('refuses waste over 100 and a formula with no sub-category', () => {
    const draft = { ...painting(), formulas: [{ ...painting().formulas[0], wasteText: '101', subCategories: [] }] };
    const problems = findProblems(draft, []);
    expect(Object.keys(problems)).toEqual(['blankMaterials:paint', 'waste:paint']);
    expect(settingsToTry(draft, draft.formulas)).toBeNull();
  });

  test('empty names wait for Save before they show', () => {
    const problems = findProblems(openNewSelection('FLOORING').draft, []);
    expect(problems.name).toBe('Type a name for this selection.');
    expect(pickShownProblems(problems, false).name).toBeUndefined();
    expect(pickShownProblems(problems, true).name).toBe(problems.name);
  });
});

describe('saving', () => {
  const list = { calculations: [ceiling], canEdit: true };

  test('the saved calculation replaces the cached one, so no conflict shows', () => {
    const saved = { ...ceiling, version: 4 };
    const next = withSavedCalculation(list, saved);
    expect(next.calculations).toEqual([saved]);
    expect(describeConflict({ id: saved.id, version: saved.version }, next.calculations)).toBe('');
  });

  test('a first save lists painting once', () => {
    const saved = { ...DEFAULT_PAINTING, id: 'p1', version: 1 };
    const next = withSavedCalculation(list, saved);
    expect(listSelections(next.calculations, openSelection(saved)).map(({ selectionKey }) => selectionKey)).toEqual(['c1', 'p1']);
  });

  test('says when someone else changed or deleted the selection', () => {
    expect(describeConflict({ id: 'c1', version: 2 }, [ceiling])).toContain('changed');
    expect(describeConflict({ id: 'gone', version: 2 }, [ceiling])).toContain('deleted');
    expect(describeConflict(null, [])).toBe('');
  });
});

describe('typed limits', () => {
  test('Starts at stops at 1,000,000 and 4 decimals', () => {
    expect(readStartsAt('1,000,000').amount).toBe(1_000_000);
    expect(readStartsAt('1000001').message).toBe('Starts at can be up to 1,000,000.');
    expect(readStartsAt('1.0005').amount).toBe(1.0005);
    expect(readStartsAt('1.00005').message).toBe('Starts at can have at most 4 decimal places.');
  });

  test('waste is 0 to 100 with at most 4 decimals', () => {
    expect(readWaste('').message).toBe('');
    expect(readWaste('100.5').message).toBe('Type the waste from 0 to 100.');
    expect(readWaste('5.12345').message).toBe('Waste can have at most 4 decimal places.');
  });

  test('waste is off until ticked, and a saved amount opens ticked', () => {
    expect(painting().formulas[0].wasteText).toBeNull();
    expect(openNewSelection('FLOORING').draft.formulas[0].wasteText).toBeNull();
    const withWaste = toDraft({ ...DEFAULT_PAINTING, formulas: [{ ...DEFAULT_PAINTING.formulas[0], wastePercent: 8 }] });
    expect(withWaste.formulas[0].wasteText).toBe('8');
    expect(toCalculation(withWaste).formulas[0].wastePercent).toBe(8);
  });

  test('a ticked waste box left empty asks for a number on Save', () => {
    const draft = { ...painting(), formulas: [{ ...painting().formulas[0], wasteText: '' }] };
    const problems = findProblems(draft, []);
    expect(pickShownProblems(problems, false)).toEqual({});
    expect(pickShownProblems(problems, true)['blankWaste:paint']).toBe('Type the waste, or untick Add waste.');
    expect(settingsToTry(draft, draft.formulas)).toBeNull();
  });

  test('a painting with no formula cannot be saved', () => {
    expect(findProblems({ ...painting(), formulas: [] }, []).formulas).toBe('Add a formula.');
  });
});

describe('piece answers', () => {
  const settings = { measurements: DEFAULT_PAINTING.measurements, formula: { ...DEFAULT_PAINTING.formulas[0], wastePercent: 5 } };
  const board = { covers: 32, coversUnit: 'sqft' };
  const typed = { numbers: { wall: 540, openings: 40, coats: 2 }, hasRefused: false };

  test('rounds up to whole pieces', () => {
    expect(answerPieces(settings, board, typed)).toMatchObject({ kind: 'pieces', pieceCount: 33 });
  });

  test('gives no answer while a typed number is refused', () => {
    expect(answerPieces(settings, board, { ...typed, hasRefused: true })).toEqual({ kind: 'none' });
  });

  test('warns when the cover unit differs or the cover number is missing', () => {
    expect(answerPieces(settings, { covers: 32, coversUnit: 'ft' }, typed)).toMatchObject({ kind: 'warning', message: expect.stringContaining('covers ft') });
    expect(answerPieces(settings, { covers: null, coversUnit: null }, typed)).toMatchObject({ kind: 'warning' });
  });
});

describe('paint preview', () => {
  const { measurements, formulas: [paintFormula] } = DEFAULT_PAINTING;
  const settings = { measurements, formula: paintFormula };
  const paintOf = (key: string, coveragePerLitre: number | null, isPriced: boolean, formulaId = 'paint'): PaintOption => ({
    key, name: key, formulaId, coveragePerLitre, tins: [{ code: `${key}-5L`, litres: 5, isPriced, priceSen: null }],
  });
  const catalogOf = (paints: PaintOption[], wastePercent: number): PaintCatalog => ({
    paints, pieces: [], canSeeCosts: true, paintingCodes: [], rawMaterialCount: 7,
    settings: { measurements, formulas: [{ ...paintFormula, wastePercent }, { ...paintFormula, id: 'other', wastePercent: 10 }] },
  });

  test('starts on a paint with a cover number and a priced tin', () => {
    const paints = [paintOf('bare', null, false), paintOf('unpriced', 100, false), paintOf('ready', 100, true)];
    expect(pickStartingPaint(paints).key).toBe('ready');
    expect(pickStartingPaint(paints.slice(0, 2)).key).toBe('bare');
  });

  test('keeps what was typed when the paint list and waste change', () => {
    const row = { ...newPaintRow(1, 'white', settings), numbers: { wall: '540', coats: '3' } };
    const before = catalogOf([paintOf('white', 100, true)], 0);
    const [adjusted] = adjustPreviewLine({ isCalculated: true, rows: [row] }, before, catalogOf([paintOf('cream', 100, true)], 8)).rows;
    expect(adjusted.key).toBe('cream');
    expect(adjusted.numbers).toMatchObject({ wall: '540', coats: '3' });
    expect(adjusted.sparePercent).toBe('8');
  });

  test('each paint takes the waste of its own formula', () => {
    const before = catalogOf([paintOf('white', 100, true)], 0);
    const moved = catalogOf([paintOf('white', 100, true, 'other')], 0);
    const [adjusted] = adjustPreviewLine({ isCalculated: true, rows: [newPaintRow(1, 'white', settings)] }, before, moved).rows;
    expect(adjusted.sparePercent).toBe('10');
  });

  test('a painting line counts paints only and says why the rest stay hidden', () => {
    const piece = { code: 'tape', name: 'Tape', subCategory: 'BOARD', covers: null, coversUnit: null, priceSen: null };
    const catalog = { ...catalogOf([paintOf('cream', 100, true)], 5), pieces: [piece, { ...piece, code: 'roller' }] };
    expect(describeShownMaterials(catalog, true)).toBe('Shows 1 of 7 raw materials. 2 hidden: no tin size.');
    expect(describeShownMaterials(catalog, false)).toBe('Shows 3 of 7 raw materials.');
  });
});

describe('several formulas', () => {
  const second = (subCategories: string[]): SelectionDraft => {
    const draft = painting();
    return { ...draft, formulas: [...draft.formulas, { ...nextFormula(draft), subCategories }] };
  };

  test('a new formula copies the first one without sub-categories or waste', () => {
    const draft = painting();
    draft.formulas[0].wasteText = '5';
    const added = nextFormula(draft);
    expect(added).toMatchObject({ subCategories: [], wasteText: null, parts: draft.formulas[0].parts });
    expect(added.id).not.toBe(draft.formulas[0].id);
  });

  test('Save refuses a repeated or missing sub-category', () => {
    const repeated = second(['PAINT_SEALANT']);
    expect(findProblems(repeated, [])[`materials:${repeated.formulas[1].id}`]).toBe('A sub-category is used twice.');
    const empty = second([]);
    const problems = findProblems(empty, []);
    expect(pickShownProblems(problems, false)).toEqual({});
    expect(pickShownProblems(problems, true)[`blankMaterials:${empty.formulas[1].id}`]).toBe('Add a sub-category.');
  });

  test('painting previews every formula in one order line', () => {
    const draft = second(['NIPPON']);
    const [group, ...others] = previewGroups(draft);
    expect(others).toEqual([]);
    expect(settingsToTry(draft, group.formulas)?.formulas).toHaveLength(2);
    expect(previewGroups(second([]))[0].formulas).toHaveLength(1);
    expect(previewGroups({ ...draft, subCategories: ['FLOORING'] })).toHaveLength(2);
  });
});

describe('removing numbers', () => {
  const partsAfter = (removedKey: string) => {
    const draft = painting();
    return withMeasurements(draft, draft.measurements.filter(({ key }) => key !== removedKey)).formulas[0].parts;
  };

  test('the first, a middle and the last number leave the formula', () => {
    expect(partsAfter('wall')).toEqual([{ sign: '+', key: 'openings' }, { sign: '*', key: 'coats' }, { sign: '/', key: 'sku_covers' }]);
    expect(partsAfter('openings').map(({ key }) => key)).toEqual(['wall', 'coats', 'sku_covers']);
    expect(partsAfter('coats').map(({ key }) => key)).toEqual(['wall', 'openings', 'sku_covers']);
  });

  test('removing all numbers empties the formula, with red text only on Save', () => {
    const empty = withMeasurements(painting(), []);
    expect(empty.formulas[0].parts).toEqual([]);
    expect(settingsToTry(empty, empty.formulas)).toBeNull();
    const problems = findProblems(empty, []);
    expect(pickShownProblems(problems, false)).toEqual({});
    expect(pickShownProblems(problems, true)['blankParts:paint']).toBe('Add a number to the formula.');
    expect(nextFormula({ ...empty, formulas: [] }).parts).toEqual([]);
  });

  test('the first number added back goes into the formula, later ones do not', () => {
    const area = { key: 'area', label: 'Area', unit: 'sqft', startsText: '' };
    const first = withMeasurements(withMeasurements(painting(), []), [area]);
    expect(first.formulas[0].parts).toEqual([{ sign: '+', key: 'area' }, { sign: '/', key: 'sku_covers' }]);
    const later = withMeasurements(first, [area, { ...area, key: 'coats', label: 'Coats' }]);
    expect(later.formulas[0].parts).toEqual(first.formulas[0].parts);
  });

  test('a stored key with no number stays as stored and blocks the preview', () => {
    const draft = toDraft({ ...DEFAULT_PAINTING, measurements: DEFAULT_PAINTING.measurements.slice(1) });
    expect(draft.formulas[0].parts[0].key).toBe('wall');
    expect(findProblems(draft, [])['parts:paint']).toContain('removed');
    expect(settingsToTry(draft, draft.formulas)).toBeNull();
  });

  test('Cancel on an unsaved painting brings back the default numbers and formula', () => {
    expect(toCalculation(openListed([], UNSAVED_PAINTING_KEY).draft)).toEqual(DEFAULT_PAINTING);
  });
});
