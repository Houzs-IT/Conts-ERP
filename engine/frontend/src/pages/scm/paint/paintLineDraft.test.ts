import { describe, expect, it } from 'vitest';
import { settingsForFormula, type FormulaSettings, type MaterialFormula } from '../../../vendor/shared/material-formula';
import {
  catalogForItem, changeMeasure, changeNumber, changePaint, changeUnit, draftFromSaved, isSameDraft, lineProblem, measureOf, newPaintRow, picksFromTins,
  readTinCount, rowProblem, switchCalculated, toSaveRequest,
} from './paintLineDraft';
import { MEASUREMENTS, NIPPON_FORMULA, PAINT_FORMULA } from './paintFixtures';
import type { PaintCatalogs, PaintLineDraft, PaintOption, PaintRowDraft, SavedPaintLine } from './paintLineTypes';
import { unpricedText } from './paintText';
import { workingText } from './paintWorking';
import { readStoredDraft } from './storedPaintDraft';

const settings: FormulaSettings = { measurements: MEASUREMENTS, formula: PAINT_FORMULA };
const easywash: PaintOption = {
  key: 'easywash', name: 'Easywash', formulaId: 'paint', coveragePerLitre: 112,
  tins: [
    { code: 'E1', litres: 1, isPriced: true, priceSen: 2600 },
    { code: 'E5', litres: 5, isPriced: true, priceSen: 11000 },
  ],
};
const catalogOf = ({ measurements, formula }: FormulaSettings) => ({ paints: [easywash], settings: { measurements, formulas: [formula] } });
const catalog = catalogOf(settings);
const nippon: PaintOption = { ...easywash, key: 'nippon', name: 'Nippon', formulaId: 'nippon' };
const mixedCatalog = {
  paints: [easywash, nippon],
  settings: { measurements: settings.measurements, formulas: [settings.formula, NIPPON_FORMULA] },
};
const savedLine: SavedPaintLine = {
  itemCode: 'WALL-PAINT',
  isCalculated: false,
  unlistedTins: [],
  closedBy: null,
  paints: [{ key: 'easywash', unit: 'sqft', litres: null, numbers: { wall: null, openings: null, coats: 2 }, sparePercent: 5, tins: [{ code: 'E5', count: 2 }] }],
};
const blankRow = (): PaintRowDraft => newPaintRow(1, 'easywash', settings);
const rowWith = (numbers: Record<string, string>, patch: Partial<PaintRowDraft> = {}): PaintRowDraft => (
  { ...blankRow(), ...patch, numbers: { ...blankRow().numbers, ...numbers } }
);
const loadDraft = (rowId = 1): PaintLineDraft => draftFromSaved(savedLine, () => rowId);
const lineOfRow = (row: PaintRowDraft, isCalculated = false): PaintLineDraft => ({ isCalculated, rows: [row] });
const pickedRow = (qty: string): PaintRowDraft => ({ ...blankRow(), picks: [{ code: 'E5', qty }] });
const noSuggestion = (): null => null;

describe('paint line draft', () => {
  it('starts a new row from the settings', () => {
    expect(blankRow()).toMatchObject({ unit: 'sqft', litres: '', numbers: { coats: '2' }, sparePercent: '' });
    const changed: FormulaSettings = {
      measurements: [{ key: 'area', label: 'Area', unit: 'sqft', startsAt: null }, { key: 'layers', label: 'Layers', unit: '', startsAt: 3 }],
      formula: { ...settings.formula, wastePercent: 8 },
    };
    expect(newPaintRow(1, 'easywash', changed)).toMatchObject({ numbers: { layers: '3' }, sparePercent: '8' });
    expect(measureOf(blankRow(), settings)).toMatchObject({ ok: true, measure: { litres: null, numbers: { wall: null, openings: null, coats: 2 } } });
  });

  it('fills counts and picks from saved tins and saves them back', () => {
    expect(loadDraft().rows[0].counts).toEqual({ E5: '2' });
    expect(loadDraft().rows[0].picks).toEqual([{ code: 'E5', qty: '2' }]);
    expect(toSaveRequest(loadDraft(), catalog).paints[0].tins).toEqual([{ code: 'E5', count: 2 }]);
    expect(isSameDraft(loadDraft(1), loadDraft(2), catalog)).toBe(true);
    expect(picksFromTins([{ code: 'E1', count: 0 }])).toEqual([{ code: null, qty: '' }]);
  });

  it('keeps tins through tick on then off', () => {
    const ticked = switchCalculated(loadDraft(), true, noSuggestion);
    expect(ticked.rows[0].counts).toEqual({ E5: '2' });
    expect(isSameDraft(switchCalculated(ticked, false, noSuggestion), loadDraft(), catalog)).toBe(true);
    expect(switchCalculated(lineOfRow(pickedRow('2')), true, noSuggestion).rows[0].counts).toEqual({ E5: '2' });
  });

  it('keeps the picked tins when a measured row is ticked again', () => {
    const measured = { ...pickedRow('3'), numbers: { wall: '540', coats: '2' } };
    expect(switchCalculated(lineOfRow(measured), true, noSuggestion).rows[0].counts).toEqual({ E5: '3' });
  });

  it('never refuses typed tins over the cover number or the formula', () => {
    const typed = { ...rowWith({ wall: '40', openings: '40' }), counts: { E5: '3' } };
    expect(rowProblem(typed, true, easywash, settings)).toBe('');
    expect(rowProblem({ ...typed, numbers: { wall: '540' } }, true, { ...easywash, coveragePerLitre: null }, settings)).toBe('');
  });

  it('does not count a tick on a line with no paint as a change', () => {
    expect(isSameDraft({ isCalculated: true, rows: [] }, { isCalculated: false, rows: [] }, catalog)).toBe(true);
  });

  it('keeps typed tins until the main amount is filled', () => {
    const typed = { ...blankRow(), counts: { E5: '3' } };
    expect(changeNumber(typed, 'openings', '40', settings).counts).toEqual({ E5: '3' });
    expect(changeNumber(typed, 'coats', '3', settings).counts).toEqual({ E5: '3' });
    expect(changeMeasure(typed, { sparePercent: '8' }, settings).counts).toEqual({ E5: '3' });
    expect(changeUnit(typed, 'L', settings).counts).toEqual({ E5: '3' });
    expect(changeNumber(typed, 'wall', '540', settings).counts).toBeNull();
    expect(changeMeasure({ ...typed, unit: 'L' }, { litres: '20' }, settings).counts).toBeNull();
  });

  it('follows the suggestion when unticking a measured row', () => {
    const measured = lineOfRow(changeNumber(blankRow(), 'wall', '540', settings), true);
    expect(toSaveRequest(measured, catalog).paints[0].tins).toBeNull();
    const unticked = switchCalculated(measured, false, () => [{ code: 'E1', count: 3 }]);
    expect(unticked.rows[0].picks).toEqual([{ code: 'E1', qty: '3' }]);
  });

  it('clears tins on paint change and the amount on unit change', () => {
    const row = { ...loadDraft().rows[0], numbers: { wall: '540', coats: '2' } };
    expect(changePaint(row, 'other')).toMatchObject({ key: 'other', numbers: { wall: '540' }, counts: null, picks: [{ code: null, qty: '' }] });
    expect(changeUnit(row, 'L', settings)).toMatchObject({ unit: 'L', litres: '', numbers: { wall: '', coats: '2' }, counts: null });
    expect(changeNumber(row, 'coats', '3', settings)).toMatchObject({ numbers: { wall: '540', coats: '3' }, counts: null });
    expect(changeMeasure(row, { sparePercent: '8' }, settings)).toMatchObject({ sparePercent: '8', counts: null });
  });

  it('reads typed numbers and refuses letters', () => {
    const readWall = (wall: string) => measureOf(rowWith({ wall }), settings);
    expect(readWall('1,000')).toMatchObject({ ok: true, measure: { numbers: { wall: 1000 } } });
    expect(readWall('9.5')).toMatchObject({ ok: true, measure: { numbers: { wall: 9.5 } } });
    expect(readWall('')).toMatchObject({ ok: true, measure: { numbers: { wall: null } } });
    expect(readWall('9a')).toMatchObject({ ok: false, field: 'numbers.wall' });
    expect(measureOf(rowWith({ wall: '540', coats: 'two' }), settings)).toMatchObject({ message: 'Type the coats as a number, like 2.' });
    expect(measureOf(rowWith({ wall: '540', openings: '$40' }), settings))
      .toMatchObject({ field: 'numbers.openings', message: 'Type the doors and windows as a number, like 40.' });
  });

  it('refuses half tins and unfinished picks', () => {
    expect(rowProblem(pickedRow('1.5'), false, easywash, settings)).toBe('type whole tins only.');
    expect(rowProblem({ ...blankRow(), counts: { E5: '0.5' } }, true, easywash, settings)).toBe('type whole tins only.');
    expect(rowProblem(pickedRow(''), false, easywash, settings)).toBe('type the quantity for Easywash, or remove it.');
    expect(lineProblem(lineOfRow(blankRow()), catalog, 'Painting, living room'))
      .toBe('Painting, living room: choose the tin size for Easywash, or remove it.');
    expect(rowProblem(pickedRow('2'), false, easywash, settings)).toBe('');
  });

  it('blocks a calculated row with nothing to go on', () => {
    const measured = rowWith({ wall: '540' });
    const problemOf = (row: PaintRowDraft, paint = easywash) => rowProblem(row, true, paint, settings);
    expect(problemOf(blankRow())).toBe('type the tins or the sqft for Easywash, or remove it.');
    expect(problemOf(measured, { ...easywash, coveragePerLitre: null })).toContain('no cover number');
    expect(problemOf(measured, { ...easywash, tins: [] })).toContain('no supplier price');
    expect(problemOf(rowWith({ wall: '100,000' }))).toContain('over 1,000 litres');
    expect(problemOf(rowWith({ wall: '40', openings: '40' }))).toContain('0 or less');
    expect(problemOf(measured)).toBe('');
    expect(problemOf({ ...blankRow(), counts: { E5: '1' } })).toBe('');
  });

  it('reads tin counts as plain whole digits up to 100,000', () => {
    expect(['', '7', '1,000', '100,000'].map(readTinCount)).toEqual([0, 7, 1000, 100000]);
    expect(['RM 5', '$5', '+5', '5.', '2.0', '-1', '10,00', '100001', 'two'].map(readTinCount)).toEqual(Array(9).fill(null));
    expect(rowProblem(pickedRow('100001'), false, easywash, settings)).toBe('Type up to 100,000 tins.');
    expect(rowProblem({ ...blankRow(), counts: { E5: '200,000' } }, true, easywash, settings)).toBe('Type up to 100,000 tins.');
    expect(rowProblem(pickedRow('+5'), false, easywash, settings)).toBe('type whole tins only.');
  });

  it('limits measurements and refuses money prefixes', () => {
    const measured = (numbers: Record<string, string>, patch: Partial<PaintRowDraft> = {}) => (
      measureOf(rowWith({ wall: '540', ...numbers }, patch), settings)
    );
    expect(measured({ coats: '1,000,000' }, { sparePercent: '100' })).toMatchObject({ ok: true });
    expect(measured({}, { sparePercent: '101' })).toMatchObject({ ok: false, field: 'sparePercent' });
    expect(measured({ wall: '1,000,001' })).toMatchObject({ message: 'Type the wall from 0 to 1,000,000.' });
    expect(measured({ wall: '540.12345' })).toMatchObject({ message: 'Wall: use at most 4 decimal places.' });
    expect(measured({ coats: '2.12345' })).toMatchObject({ message: 'Coats: use at most 4 decimal places.' });
    expect(measured({ wall: 'RM 540' })).toMatchObject({ ok: false, field: 'numbers.wall' });
    expect(measureOf({ ...blankRow(), unit: 'L', litres: '1001' }, settings)).toMatchObject({ field: 'litres', message: 'Type up to 1,000 litres.' });
    expect(measureOf({ ...blankRow(), unit: 'L', litres: '0' }, settings)).toMatchObject({ ok: false, field: 'litres' });
  });

  it('never sends a hidden box the server would refuse', () => {
    const hidden = rowWith({ coats: 'x' }, { picks: [{ code: 'E5', qty: '2' }], sparePercent: '200' });
    const sent = (row: PaintRowDraft, isCalculated: boolean) => toSaveRequest(lineOfRow(row, isCalculated), catalog).paints[0];
    expect(sent(hidden, false)).toMatchObject({ numbers: { wall: null, coats: null }, sparePercent: 0 });
    const litres: PaintRowDraft = { ...hidden, unit: 'L', litres: '20', numbers: { openings: 'x' }, counts: { E5: '4' } };
    expect(sent(litres, true)).toMatchObject({ litres: 20, numbers: { wall: null, openings: null, coats: null }, sparePercent: 0 });
    expect(rowProblem(litres, true, easywash, settings)).toBe('');
    expect(rowProblem(rowWith({ wall: 'abc' }, { picks: [{ code: 'E5', qty: '2' }] }), false, easywash, settings)).toBe('');
  });

  it('copes with a number that was renamed or removed after the line was saved', () => {
    const saved: SavedPaintLine = {
      ...savedLine,
      paints: [{ ...savedLine.paints[0], numbers: { oldWall: 540, coats: 3 } }],
    };
    const draft = draftFromSaved(saved, () => 1);
    expect(isSameDraft(draft, draftFromSaved(saved, () => 2), catalog)).toBe(true);
    expect(toSaveRequest(draft, catalog).paints[0].numbers).toEqual({ wall: null, openings: null, coats: 3 });
    expect(lineProblem(draft, catalog, 'Painting')).toBe('');
  });

  it('treats waste as optional', () => {
    const blankWaste = rowWith({ wall: '540' });
    const zeroWaste = { ...blankWaste, sparePercent: '0' };
    expect(rowProblem(blankWaste, true, easywash, settings)).toBe('');
    expect(toSaveRequest(lineOfRow(blankWaste, true), catalog).paints[0].sparePercent).toBe(0);
    expect(isSameDraft(lineOfRow(blankWaste, true), lineOfRow(zeroWaste, true), catalog)).toBe(true);
    const unread = { coats: 'x', wall: '540' };
    expect(isSameDraft(lineOfRow(rowWith(unread), true), lineOfRow(rowWith(unread, { sparePercent: '0' }), true), catalog)).toBe(true);
    expect(draftFromSaved({ ...savedLine, paints: [{ ...savedLine.paints[0], sparePercent: 0 }] }, () => 1).rows[0].sparePercent).toBe('');
    expect(loadDraft().rows[0].sparePercent).toBe('5');
  });

  it('takes a cleared box as its starting value', () => {
    const cleared = rowWith({ wall: '540', coats: '' });
    expect(rowProblem(cleared, true, easywash, settings)).toBe('');
    expect(toSaveRequest(lineOfRow(cleared, true), catalog).paints[0].numbers).toEqual({ wall: 540, openings: null, coats: null });
  });

  it('writes the working out in numbers only', () => {
    const measure = toSaveRequest(lineOfRow(rowWith({ wall: '540', openings: '40' }, { sparePercent: '5' }), true), catalog).paints[0];
    const suggestion = { litres: 9.4, exactLitres: 9.375, beforeWasteLitres: 8.93, coveragePerLitre: 112, hasUnpricedTin: false, mixes: [] };
    expect(workingText(settings, measure, suggestion))
      .toBe('(540 − 40) × 2 ÷ 112 × 1.05 = 9.38 L');
    expect(workingText(settings, { ...measure, sparePercent: 0 }, { ...suggestion, exactLitres: 8.93 }))
      .toBe('(540 − 40) × 2 ÷ 112 = 8.93 L');
  });

  it('works with a formula of one number', () => {
    const single: FormulaSettings = {
      measurements: [{ key: 'area', label: 'Area', unit: 'sqft', startsAt: null }],
      formula: { id: 'one', text: '{Area} / {SKU covers}', subCategories: [], materialIds: [], wastePercent: 0 },
    };
    const row = { ...newPaintRow(1, 'easywash', single), numbers: { area: '224' } };
    expect(rowProblem(row, true, easywash, single)).toBe('');
    const measure = toSaveRequest(lineOfRow(row, true), catalogOf(single)).paints[0];
    expect(measure.numbers).toEqual({ area: 224 });
    expect(workingText(single, measure, { litres: 2, exactLitres: 2, beforeWasteLitres: 2, coveragePerLitre: 112, hasUnpricedTin: false, mixes: [] }))
      .toBe('224 ÷ 112 = 2 L');
  });

  it('works out two paints on one line with their own formulas', () => {
    const rows = [rowWith({ wall: '112', coats: 'x' }, { key: 'nippon' }), rowWith({ wall: '112', coats: 'x' }, { id: 2 })];
    expect(lineProblem({ isCalculated: true, rows: [rows[0]] }, mixedCatalog, 'Painting')).toBe('');
    expect(lineProblem({ isCalculated: true, rows }, mixedCatalog, 'Painting')).toBe('Painting: Type the coats as a number, like 2.');
    const unreadWaste = { isCalculated: true, rows: rows.map((row) => ({ ...row, sparePercent: 'x' })) };
    expect(toSaveRequest(unreadWaste, mixedCatalog).paints.map(({ sparePercent }) => sparePercent)).toEqual([10, 0]);
  });

  it('swaps the waste and keeps the numbers when the new paint has another formula', () => {
    const typed = rowWith({ wall: '540', openings: '40' }, { sparePercent: '3', counts: { E5: '2' } });
    const moved = changePaint(typed, 'nippon', mixedCatalog);
    expect(moved).toMatchObject({ key: 'nippon', numbers: typed.numbers, sparePercent: '10', counts: null });
    expect(changePaint(moved, 'easywash', mixedCatalog).sparePercent).toBe('');
    expect(changePaint(typed, 'easywash', mixedCatalog).sparePercent).toBe('3');
  });

  it('takes the main number and defaults from a formula without Wall', () => {
    const doorFormula: MaterialFormula = { id: 'door', text: '{Doors} * {Layers} / {SKU covers}', subCategories: [], materialIds: [], wastePercent: 0 };
    const doorCatalog = {
      paints: [easywash, { ...easywash, key: 'varnish', formulaId: 'door' }],
      settings: {
        measurements: [
          ...MEASUREMENTS,
          { key: 'doors', label: 'Doors', unit: 'sqft', startsAt: null },
          { key: 'layers', label: 'Layers', unit: '', startsAt: 3 },
        ],
        formulas: [PAINT_FORMULA, doorFormula],
      },
    };
    const moved = changePaint(rowWith({ wall: '540' }), 'varnish', doorCatalog);
    expect(moved.numbers).toMatchObject({ wall: '540', layers: '3' });
    const doorSettings = settingsForFormula(doorCatalog.settings, 'door');
    expect(rowProblem(moved, true, easywash, doorSettings)).toBe('type the tins or the sqft for Easywash, or remove it.');
    const filled = changeNumber(moved, 'doors', '112', doorSettings);
    expect(rowProblem(filled, true, easywash, doorSettings)).toBe('');
    expect(toSaveRequest(lineOfRow(filled, true), doorCatalog).paints[0].numbers).toEqual({ doors: 112, layers: 3 });
  });

  it('picks the calculation that lists the item code, else the main one', () => {
    const main = { itemCodes: [], pieces: [], ...catalog };
    const other = { ...main, itemCodes: ['DOOR-PAINT'], paints: [nippon] };
    const catalogs: PaintCatalogs = { catalogs: [main, other], canSeeCosts: true, paintingCodes: [] };
    expect(catalogForItem(catalogs, ' DOOR-PAINT ')).toMatchObject({ itemCode: 'DOOR-PAINT', canSeeCosts: true, paints: [nippon] });
    expect(catalogForItem(catalogs, 'WALL-PAINT')).toMatchObject({ itemCode: 'WALL-PAINT', paints: [easywash] });
    expect(lineProblem(lineOfRow(blankRow()), catalogForItem(catalogs, 'DOOR-PAINT'), 'Painting'))
      .toBe('Painting: choose another paint, or remove this one.');
  });

  it('converts an older browser draft and survives garbage', () => {
    let lastId = 0;
    const takeId = (): number => (lastId += 1);
    const older = { id: 'x', key: 'easywash', need: '540', unit: 'sqft', openings: '40', coats: '3', sparePercent: '5', counts: null, picks: [{ code: 'E5', qty: '2' }] };
    const draft = readStoredDraft({ isCalculated: true, rows: [older, { ...older, unit: 'L', need: '20' }, null, 7, { key: 3 }] }, takeId);
    expect(draft?.rows).toHaveLength(2);
    expect(draft?.rows[0]).toMatchObject({ id: 1, litres: '', numbers: { wall: '540', openings: '40', coats: '3' } });
    expect(draft?.rows[1]).toMatchObject({ id: 2, litres: '20', numbers: { wall: '', openings: '40' } });
    expect(readStoredDraft(draft, takeId)?.rows[0].numbers).toEqual(draft?.rows[0].numbers);
    expect([null, 'x', [], { rows: 'x' }].map((stored) => readStoredDraft(stored, takeId))).toEqual(Array(4).fill(null));
    expect(readStoredDraft({ rows: [{ key: 'easywash', picks: 'x', counts: 4, numbers: [1] }] }, takeId)?.rows[0])
      .toMatchObject({ counts: null, picks: [{ code: null, qty: '' }], numbers: {} });
  });
});

describe('unpricedText', () => {
  const tin = (litres: number, isPriced: boolean): { litres: number; isPriced: boolean } => ({ litres, isPriced });

  it('names the sizes left out, and says there is no suggestion when no size has a price', () => {
    expect(unpricedText([tin(1, true)])).toBe('');
    expect(unpricedText([tin(1, true), tin(5, false)])).toContain('5L has no supplier price');
    expect(unpricedText([tin(1, false), tin(5, false), tin(18, false), tin(20, true)])).toContain('1L, 5L and 18L have no supplier price');
    expect(unpricedText([tin(1, false), tin(5, false)])).toContain('Type the tins yourself');
  });
});
