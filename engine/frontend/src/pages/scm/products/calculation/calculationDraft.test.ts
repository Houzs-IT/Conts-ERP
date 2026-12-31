import { describe, expect, test } from 'vitest';
import type { SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import { withSavedCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import {
  UNSAVED_PAINTING_KEY, describeConflict, findProblems, hasChanges, listSelections, nameOfSelection, newFormula, openListed, openNewSelection,
  openSelection, pickShownProblems, readDefault, readWaste, settingsToTry, toCalculation, toDraft, withMeasurements, type SelectionDraft,
} from './calculationDraft';
import { answerPieces } from './pieceAnswer';

const WALL_FORMULA = '({Wall} - {Doors and windows}) * {Coats} / {SKU covers}';
const painting: SavedMaterialCalculation = {
  id: 'p1', version: 3, workSkuId: 'work-painting', name: 'Works - Painting',
  measurements: [
    { key: 'wall', label: 'Wall', unit: 'sqft', startsAt: null },
    { key: 'openings', label: 'Doors and windows', unit: 'sqft', startsAt: null },
    { key: 'coats', label: 'Coats', unit: '', startsAt: 2 },
  ],
  formulas: [{ id: 'paint', text: WALL_FORMULA, materialIds: ['white'], wastePercent: 0 }],
};
const draftOf = (changes: Partial<SelectionDraft> = {}): SelectionDraft => ({ ...toDraft(painting), ...changes });
const relabel = (draft: SelectionDraft, labels: Record<string, string>): SelectionDraft => (
  withMeasurements(draft, draft.measurements.map((measurement) => ({ ...measurement, label: labels[measurement.key] ?? measurement.label })))
);

describe('opening', () => {
  test('a saved calculation opens and saves back unchanged', () => {
    const { measurements, formulas, workSkuId } = painting;
    expect(toCalculation(draftOf())).toEqual({ measurements, formulas, workSkuId });
    expect(hasChanges(openSelection(painting))).toBe(false);
  });

  test('the default painting is not saved until Save', () => {
    const opened = openListed([{ ...painting, id: null, version: 0 }]);
    expect(opened.selectionKey).toBe(UNSAVED_PAINTING_KEY);
    expect(opened.saved).toBeNull();
  });

  test('a new work starts with nothing picked and is listed last', () => {
    const opened = openNewSelection();
    expect(opened.draft).toMatchObject({ workSkuId: null, measurements: [] });
    expect(nameOfSelection(opened, [])).toBe('New work');
    expect(listSelections([painting], opened).map(({ selectionKey }) => selectionKey)).toEqual(['p1', opened.selectionKey]);
  });
});

describe('renaming an input', () => {
  test('changes its name in the formula', () => {
    expect(relabel(draftOf(), { wall: 'Wall area' }).formulas[0].text).toBe('({Wall area} - {Doors and windows}) * {Coats} / {SKU covers}');
  });

  test('keeps the last good name while the new one is blank or already used', () => {
    expect(relabel(draftOf(), { wall: '' }).formulas[0].text).toBe(WALL_FORMULA);
    const repeated = relabel(draftOf(), { wall: 'Coats' });
    expect(repeated.formulas[0].text).toBe(WALL_FORMULA);
    expect(relabel(repeated, { coats: 'Layers' }).formulas[0].text).toBe('({Coats} - {Doors and windows}) * {Layers} / {SKU covers}');
  });

  test('two inputs can swap names', () => {
    const halfway = relabel(draftOf(), { wall: 'Coats' });
    expect(relabel(halfway, { coats: 'Wall' }).formulas[0].text).toBe('({Coats} - {Doors and windows}) * {Wall} / {SKU covers}');
  });

  test('takes braces out of a name', () => {
    expect(relabel(draftOf(), { wall: '{Big} wall' }).measurements[0].label).toBe('Big wall');
  });
});

describe('problems', () => {
  test('a complete calculation has none', () => {
    expect(findProblems(draftOf(), [])).toEqual({});
  });

  test('a removed input is named in the formula message', () => {
    const draft = withMeasurements(draftOf(), draftOf().measurements.slice(1));
    expect(findProblems(draft, [])['text:paint']).toBe('{Wall} is not one of the inputs. Fix it or take it out.');
    expect(settingsToTry(draft, draft.formulas[0], 'white')).toBeNull();
  });

  test('one work has one calculation, and a SKU is in one formula', () => {
    expect(findProblems(draftOf(), ['work-painting']).work).toContain('already has a calculation');
    const second = { ...newFormula(WALL_FORMULA), materialIds: ['white'] };
    expect(findProblems(draftOf({ formulas: [...draftOf().formulas, second] }), [])[`materials:${second.id}`]).toContain('in two formulas');
  });

  test('empty fields wait for Save before they show', () => {
    const problems = findProblems(openNewSelection().draft, []);
    expect(pickShownProblems(problems, false)).toEqual({});
    expect(pickShownProblems(problems, true).blankWork).toBe('Pick the work.');
  });

  test('limits the default and the waste', () => {
    expect(readDefault('1000001').message).toBe('Default can be up to 1,000,000.');
    expect(readWaste('100.5').message).toBe('Type the waste from 0 to 100.');
  });
});

describe('saving', () => {
  test('the saved calculation replaces the cached one, or the unsaved default', () => {
    const list = { calculations: [{ ...painting, id: null, version: 0 }], canEdit: true };
    expect(withSavedCalculation(list, painting).calculations).toEqual([painting]);
  });

  test('says when someone else changed or deleted it', () => {
    expect(describeConflict({ id: 'p1', version: 2 }, [painting])).toContain('changed');
    expect(describeConflict({ id: 'gone', version: 2 }, [painting])).toContain('deleted');
    expect(describeConflict(null, [])).toBe('');
  });
});

describe('piece answers', () => {
  const settings = { measurements: painting.measurements, formula: { ...painting.formulas[0], wastePercent: 5 } };
  const typed = { numbers: { wall: 540, openings: 40, coats: 2 }, hasRefused: false };

  test('rounds up to whole pieces', () => {
    expect(answerPieces(settings, { covers: 32, coversUnit: 'sqft' }, typed)).toMatchObject({ kind: 'pieces', pieceCount: 33 });
  });

  test('warns when the cover unit differs or the cover number is missing', () => {
    expect(answerPieces(settings, { covers: 32, coversUnit: 'ft' }, typed)).toMatchObject({ kind: 'warning' });
    expect(answerPieces(settings, { covers: null, coversUnit: null }, typed)).toMatchObject({ kind: 'warning' });
  });
});
