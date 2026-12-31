import { describe, expect, test } from 'vitest';
import type { SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import { withSavedCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import {
  UNSAVED_PAINTING_KEY, canSaveDraft, coveredMaterials, describeConflict, describePicked, findCoverageHint, findMoving, findProblems, hasChanges, listSelections, listTemplates, nameOfSelection, openListed, openNewSelection,
  openSelection, pickShownProblems, readDefault, readWaste, settingsToTry, othersOfWork, toCalculation, toDraft, toDraftCalculation, withMeasurements, withSubCategory, withTemplate, withWork, type SelectionDraft,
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
  formulas: [{ id: 'paint', text: WALL_FORMULA, subCategories: ['NIPPON'], materialIds: ['white'], wastePercent: 0 }],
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

describe('copying a template', () => {
  const noChoices = { works: [], subCategories: [] };
  const [paint, ...saved] = listTemplates([painting].map(openSelection), openNewSelection(), noChoices);

  test('Paint fills the inputs and formula, and keeps the work and SKUs', () => {
    const copied = withTemplate(draftOf(), paint);
    expect(copied).toMatchObject({ workSkuId: 'work-painting', formula: { id: 'paint', subCategories: ['NIPPON'], materialIds: ['white'] } });
    expect(findProblems(copied)).toEqual({});
    expect(findCoverageHint(copied.formula.text, copied.measurements)).toBe('');
  });

  test('other saved formulas are offered, but not the open one', () => {
    expect(saved.map(({ text }) => text)).toEqual([WALL_FORMULA]);
    expect(listTemplates([openSelection(painting)], openSelection(painting), noChoices)).toHaveLength(1);
  });

  test('a Coverage input that the formula does not use yet gets a hint', () => {
    expect(findCoverageHint(WALL_FORMULA, paint.measurements)).toBe('Change {SKU covers} to {Coverage}.');
    expect(findCoverageHint('{Wall} * {Coats}', draftOf().measurements)).toContain('3. Inputs');
  });
});

describe('renaming an input', () => {
  test('changes its name in the formula', () => {
    expect(relabel(draftOf(), { wall: 'Wall area' }).formula.text).toBe('({Wall area} - {Doors and windows}) * {Coats} / {SKU covers}');
  });

  test('keeps the last good name while the new one is blank or already used', () => {
    expect(relabel(draftOf(), { wall: '' }).formula.text).toBe(WALL_FORMULA);
    const repeated = relabel(draftOf(), { wall: 'Coats' });
    expect(repeated.formula.text).toBe(WALL_FORMULA);
    expect(relabel(repeated, { coats: 'Layers' }).formula.text).toBe('({Coats} - {Doors and windows}) * {Layers} / {SKU covers}');
  });

  test('two inputs can swap names', () => {
    const halfway = relabel(draftOf(), { wall: 'Coats' });
    expect(relabel(halfway, { coats: 'Wall' }).formula.text).toBe('({Coats} - {Doors and windows}) * {Wall} / {SKU covers}');
  });

  test('takes braces out of a name', () => {
    expect(relabel(draftOf(), { wall: '{Big} wall' }).measurements[0].label).toBe('Big wall');
  });
});

describe('problems', () => {
  test('a complete calculation has none', () => {
    expect(findProblems(draftOf())).toEqual({});
  });

  test('a removed input is named in the formula message', () => {
    const draft = withMeasurements(draftOf(), draftOf().measurements.slice(1));
    expect(findProblems(draft).text).toBe('{Wall} is not one of the inputs. Fix it or take it out.');
    expect(settingsToTry(draft, 'white')).toBeNull();
  });

  test('empty fields wait for Save before they show', () => {
    const problems = findProblems(openNewSelection().draft);
    expect(pickShownProblems(problems, false)).toEqual({});
    expect(pickShownProblems(problems, true).blankWork).toBe('Pick the work.');
  });

  test('limits the default and the waste', () => {
    expect(readDefault('1000001').message).toBe('Default can be up to 1,000,000.');
    expect(readWaste('100.5').message).toBe('Type the waste from 0 to 100.');
  });
});

describe('several formulas for one work', () => {
  const nippon = (id: string) => ({ id, name: id, subCategory: 'NIPPON', covers: null, coversUnit: null, isPaint: true, isActive: true });
  const materials = [nippon('white'), nippon('sealer'), { ...nippon('dulux'), subCategory: 'DULUX' }];
  const labels = { subCategories: [{ code: 'NIPPON', label: 'Nippon Paint' }] };
  const saved = openSelection(painting);

  test('a second one for the same work starts with the same inputs and formula, and no SKU', () => {
    const second = withWork(openNewSelection().draft, 'work-painting', [saved]);
    expect(second.measurements).toEqual(saved.draft.measurements);
    expect(second.formula).toMatchObject({ text: WALL_FORMULA, subCategories: [], materialIds: [] });
    expect(second.formula.id).not.toBe('paint');
    expect(withWork(saved.draft, 'work-door', [saved])).toEqual({ ...saved.draft, workSkuId: 'work-door' });
  });

  test('ticking a brand takes in its single SKUs', () => {
    const ticked = withSubCategory({ ...saved.draft.formula, subCategories: [], materialIds: ['white', 'dulux'] }, 'NIPPON', true, materials);
    expect(ticked).toMatchObject({ subCategories: ['NIPPON'], materialIds: ['dulux'] });
    expect(describePicked(ticked, labels)).toBe('Nippon Paint, 1 SKU');
  });

  test('a SKU picked by itself elsewhere leaves the brand, and a picked brand is named as moving', () => {
    const single = { ...saved, selectionKey: 'other', draft: draftOf({ formula: { ...saved.draft.formula, subCategories: [], materialIds: ['sealer'] } }) };
    expect(coveredMaterials(saved.draft.formula, [single], materials).map(({ id }) => id)).toEqual(['white']);
    expect(findMoving(saved.draft.formula, [saved])).toEqual({ subCategories: ['NIPPON'], materialIds: ['white'] });
    expect(findMoving(saved.draft.formula, [single])).toEqual({ subCategories: [], materialIds: [] });
  });
});

describe('drafts', () => {
  const drafted = openSelection({ ...painting, id: 'd1', ...toDraftCalculation(draftOf()) });

  test('only a formula that orders never used can be saved as a draft', () => {
    expect(canSaveDraft(openNewSelection())).toBe(true);
    expect(canSaveDraft(drafted)).toBe(true);
    expect(canSaveDraft(openSelection(painting))).toBe(false);
    expect(canSaveDraft(openSelection({ ...painting, id: null, version: 0 }))).toBe(false);
  });

  test('a draft holds no SKUs, and saving it in full clears the mark', () => {
    expect(othersOfWork([drafted], openSelection(painting))).toEqual([]);
    expect(toCalculation(drafted.draft).formulas[0]).not.toHaveProperty('isDraft');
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
