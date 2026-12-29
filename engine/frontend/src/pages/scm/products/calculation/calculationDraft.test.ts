import { describe, expect, test } from 'vitest';
import { DEFAULT_PAINTING, type SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import {
  UNSAVED_PAINTING_KEY, findProblems, hasChanges, listSelections, openListed, openNewSelection,
  pickShownProblems, settingsToTry, toCalculation, toDraft, type SelectionDraft,
} from './calculationDraft';
import { parseTypedAmount } from './typedAmount';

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
