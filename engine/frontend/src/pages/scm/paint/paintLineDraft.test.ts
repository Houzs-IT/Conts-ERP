import { describe, expect, it } from 'vitest';
import {
  changeMeasure, changePaint, draftFromSaved, isSameDraft, lineProblem, measureOf, newPaintRow, picksFromTins, readTinCount, rowProblem,
  switchCalculated, toSaveRequest,
} from './paintLineDraft';
import type { PaintLineDraft, PaintOption, PaintRowDraft, SavedPaintLine } from './paintLineTypes';

const easywash: PaintOption = {
  key: 'easywash', name: 'Easywash', coveragePerLitre: 112,
  tins: [
    { code: 'E1', litres: 1, isPriced: true, priceSen: 2600 },
    { code: 'E5', litres: 5, isPriced: true, priceSen: 11000 },
  ],
};
const savedLine: SavedPaintLine = {
  isCalculated: false,
  unlistedTins: [],
  closedBy: null,
  paints: [{ key: 'easywash', need: null, unit: 'sqft', openings: null, coats: 2, sparePercent: 5, tins: [{ code: 'E5', count: 2 }] }],
};
const loadDraft = (rowId = 1): PaintLineDraft => draftFromSaved(savedLine, () => rowId);
const lineOfRow = (row: PaintRowDraft, isCalculated = false): PaintLineDraft => ({ isCalculated, rows: [row] });
const pickedRow = (qty: string): PaintRowDraft => ({ ...newPaintRow(1, 'easywash'), picks: [{ code: 'E5', qty }] });
const noSuggestion = (): null => null;

describe('paint line draft', () => {
  it('fills counts and picks from saved tins and saves them back', () => {
    expect(loadDraft().rows[0].counts).toEqual({ E5: '2' });
    expect(loadDraft().rows[0].picks).toEqual([{ code: 'E5', qty: '2' }]);
    expect(toSaveRequest(loadDraft(), [easywash]).paints[0].tins).toEqual([{ code: 'E5', count: 2 }]);
    expect(isSameDraft(loadDraft(1), loadDraft(2))).toBe(true);
    expect(picksFromTins([{ code: 'E1', count: 0 }])).toEqual([{ code: null, qty: '' }]);
  });

  it('keeps tins through tick on then off', () => {
    const ticked = switchCalculated(loadDraft(), true, noSuggestion);
    expect(ticked.rows[0].counts).toEqual({ E5: '2' });
    expect(isSameDraft(switchCalculated(ticked, false, noSuggestion), loadDraft())).toBe(true);
  });

  it('follows the suggestion when unticking a measured row', () => {
    const measured = lineOfRow(changeMeasure(newPaintRow(1, 'easywash'), { need: '540' }), true);
    expect(toSaveRequest(measured, [easywash]).paints[0].tins).toBeNull();
    const unticked = switchCalculated(measured, false, () => [{ code: 'E1', count: 3 }]);
    expect(unticked.rows[0].picks).toEqual([{ code: 'E1', qty: '3' }]);
  });

  it('clears tins on paint change and need on unit change', () => {
    const row = { ...loadDraft().rows[0], need: '540' };
    expect(changePaint(row, 'other')).toMatchObject({ key: 'other', need: '540', counts: null, picks: [{ code: null, qty: '' }] });
    expect(changeMeasure(row, { unit: 'L' })).toMatchObject({ unit: 'L', need: '', counts: null });
    expect(changeMeasure(row, { coats: '3' })).toMatchObject({ need: '540', counts: null });
  });

  it('reads typed numbers and refuses letters', () => {
    const readNeed = (need: string) => measureOf({ ...newPaintRow(1, 'easywash'), need });
    expect(readNeed('1,000')).toMatchObject({ ok: true, measure: { need: 1000 } });
    expect(readNeed('9.5')).toMatchObject({ ok: true, measure: { need: 9.5 } });
    expect(readNeed('')).toMatchObject({ ok: true, measure: { need: null } });
    expect(readNeed('9a')).toMatchObject({ ok: false, field: 'need' });
    expect(measureOf({ ...newPaintRow(1, 'easywash'), need: '40', openings: '40' })).toMatchObject({ ok: false, field: 'openings' });
  });

  it('refuses half tins and unfinished picks', () => {
    expect(rowProblem(pickedRow('1.5'), false, easywash)).toBe('type whole tins only.');
    expect(rowProblem({ ...newPaintRow(1, 'easywash'), counts: { E5: '0.5' } }, true, easywash)).toBe('type whole tins only.');
    expect(rowProblem(pickedRow(''), false, easywash)).toBe('type the quantity for Easywash, or remove it.');
    expect(lineProblem(lineOfRow(newPaintRow(1, 'easywash')), [easywash], 'Painting, living room'))
      .toBe('Painting, living room: choose the tin size for Easywash, or remove it.');
    expect(rowProblem(pickedRow('2'), false, easywash)).toBe('');
  });

  it('blocks a calculated row with nothing to go on', () => {
    const blank = newPaintRow(1, 'easywash');
    const measured = { ...blank, need: '540' };
    expect(rowProblem(blank, true, easywash)).toContain('type the tins or the sqft');
    expect(rowProblem(measured, true, { ...easywash, coveragePerLitre: null })).toContain('no coverage');
    expect(rowProblem(measured, true, { ...easywash, tins: [] })).toContain('no supplier price');
    expect(rowProblem({ ...blank, need: '100,000' }, true, easywash)).toContain('over 1,000 litres');
    expect(rowProblem(measured, true, easywash)).toBe('');
  });

  it('reads tin counts as plain whole digits up to 100,000', () => {
    expect(['', '7', '1,000', '100,000'].map(readTinCount)).toEqual([0, 7, 1000, 100000]);
    expect(['RM 5', '$5', '+5', '5.', '2.0', '-1', '10,00', '100001', 'two'].map(readTinCount)).toEqual(Array(9).fill(null));
    expect(rowProblem(pickedRow('100001'), false, easywash)).toBe('Type up to 100,000 tins.');
    expect(rowProblem({ ...newPaintRow(1, 'easywash'), counts: { E5: '200,000' } }, true, easywash)).toBe('Type up to 100,000 tins.');
    expect(rowProblem(pickedRow('+5'), false, easywash)).toBe('type whole tins only.');
  });

  it('limits measurements and refuses money prefixes', () => {
    const measured = (patch: Partial<PaintRowDraft>) => measureOf({ ...newPaintRow(1, 'easywash'), need: '540', ...patch });
    expect(measured({ coats: '20', sparePercent: '100' })).toMatchObject({ ok: true });
    expect(measured({ coats: '21' })).toMatchObject({ ok: false, field: 'coats' });
    expect(measured({ coats: '0' })).toMatchObject({ ok: false, field: 'coats' });
    expect(measured({ sparePercent: '101' })).toMatchObject({ ok: false, field: 'sparePercent' });
    expect(measured({ need: '1,000,001' })).toMatchObject({ message: 'That area is too large. Check the sqft.' });
    expect(measured({ need: '540.12345' })).toMatchObject({ message: 'Use at most 4 decimal places.' });
    expect(measured({ need: 'RM 540' })).toMatchObject({ ok: false, field: 'need' });
    expect(measured({ openings: '$40' })).toMatchObject({ ok: false, field: 'openings' });
  });

  it('never sends a hidden box the server would refuse', () => {
    const hidden = { ...pickedRow('2'), coats: '99', sparePercent: 'x' };
    const sent = (row: PaintRowDraft, isCalculated: boolean) => toSaveRequest(lineOfRow(row, isCalculated), [easywash]).paints[0];
    expect(sent(hidden, false)).toMatchObject({ coats: 2, sparePercent: 5 });
    expect(sent({ ...hidden, need: '540', openings: '600' }, false)).toMatchObject({ need: 540, openings: null });
    const litres: PaintRowDraft = { ...hidden, unit: 'L', need: '20', openings: 'x', counts: { E5: '4' } };
    expect(sent(litres, true)).toMatchObject({ need: 20, openings: null, coats: 2, sparePercent: 5 });
    expect(rowProblem(litres, true, easywash)).toBe('');
    expect(rowProblem({ ...hidden, need: 'abc' }, false, easywash)).toBe('');
  });
});
