import { describe, expect, test } from 'vitest';
import { DEFAULT_PAINTING, type SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import {
  UNSAVED_PAINTING_KEY, findProblems, hasChanges, listSelections, openListed, openNewSelection,
  describeConflict, openSelection, pickShownProblems, readStartsAt, readWaste, settingsToTry, toCalculation, toDraft, type SelectionDraft,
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
    expect(settingsToTry(draft, draft.formulas[0])).toBeNull();
  });

  test('refuses waste over 100 and a formula with no sub-category', () => {
    const draft = { ...painting(), formulas: [{ ...painting().formulas[0], wasteText: '101', subCategories: [] }] };
    const problems = findProblems(draft, []);
    expect(Object.keys(problems)).toEqual(['materials:paint', 'waste:paint']);
    expect(settingsToTry(draft, draft.formulas[0])).toBeNull();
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
    expect(settingsToTry(draft, draft.formulas[0])).toBeNull();
  });

  test('a painting with no formula cannot be saved', () => {
    expect(findProblems({ ...painting(), formulas: [] }, []).formulas).toBe('There is no formula yet. Add one.');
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
  const settings = { measurements: DEFAULT_PAINTING.measurements, formula: DEFAULT_PAINTING.formulas[0] };
  const paintOf = (key: string, coveragePerLitre: number | null, isPriced: boolean): PaintOption => ({
    key, name: key, coveragePerLitre, tins: [{ code: `${key}-5L`, litres: 5, isPriced, priceSen: null }],
  });
  const catalogOf = (paints: PaintOption[], wastePercent: number): PaintCatalog => ({
    paints, pieces: [], canSeeCosts: true, paintingCodes: [], rawMaterialCount: 7,
    settings: { ...settings, formula: { ...settings.formula, wastePercent } },
  });

  test('starts on a paint with a cover number and a priced tin', () => {
    const paints = [paintOf('bare', null, false), paintOf('unpriced', 100, false), paintOf('ready', 100, true)];
    expect(pickStartingPaint(paints).key).toBe('ready');
    expect(pickStartingPaint(paints.slice(0, 2)).key).toBe('bare');
  });

  test('keeps what was typed when the paint list and waste change', () => {
    const row = { ...newPaintRow(1, 'white', settings), numbers: { wall: '540', coats: '3' } };
    const [adjusted] = adjustPreviewLine({ isCalculated: true, rows: [row] }, settings, catalogOf([paintOf('cream', 100, true)], 8)).rows;
    expect(adjusted.key).toBe('cream');
    expect(adjusted.numbers).toMatchObject({ wall: '540', coats: '3' });
    expect(adjusted.sparePercent).toBe('8');
  });

  test('a painting line counts paints only and says why the rest stay hidden', () => {
    const piece = { code: 'tape', name: 'Tape', subCategory: 'BOARD', covers: null, coversUnit: null, priceSen: null };
    const catalog = { ...catalogOf([paintOf('cream', 100, true)], 5), pieces: [piece, { ...piece, code: 'roller' }] };
    expect(describeShownMaterials(catalog, true)).toBe('Staff only see these 1 of 7 raw materials on the order line. 2 have no tin size, like 5L, so they stay hidden. Add the size in SKU master.');
    expect(describeShownMaterials(catalog, false)).toBe('Staff only see these 3 of 7 raw materials on the order line.');
  });
});
