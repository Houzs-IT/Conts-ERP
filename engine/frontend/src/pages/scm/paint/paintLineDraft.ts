import {
  MAX_WASTE_PERCENT, settingsForFormula, solveFormula,
  type CalculationSettings, type FormulaSettings, type Measurement,
} from '../../../vendor/shared/material-formula';
import type {
  PaintCatalog, PaintCatalogs, PaintLineDraft, PaintMeasure, PaintOption, PaintRowDraft, PaintSaveRequest, PaintTinPick, SavedPaintLine, TinCount,
} from './paintLineTypes';

const MAX_LITRES = 1000;
const MAX_NUMBER = 1_000_000;
const MAX_TINS = 100_000;
const MAX_DECIMALS = 4;
const EXAMPLE_MAIN_NUMBER = 540;
const EXAMPLE_OTHER_NUMBER = 40;
const WHOLE_DIGITS = String.raw`(\d+|\d{1,3}(,\d{3})+)`;
const WHOLE_PATTERN = new RegExp(`^${WHOLE_DIGITS}$`);
const DECIMAL_PATTERN = new RegExp(`^(${WHOLE_DIGITS}(\\.\\d*)?|\\.\\d+)$`);

type PaintList = Pick<PaintCatalog, 'paints' | 'settings'>;
export type MeasureField = 'litres' | 'sparePercent' | `numbers.${string}`;
type Refusal = { ok: false; message: string; field: MeasureField };
type MeasureResult = { ok: true; measure: PaintMeasure } | Refusal;

const wasteText = (percent: number): string => (percent > 0 ? String(percent) : '');

const blankPicks = (): PaintTinPick[] => [{ code: null, qty: '' }];

const toNumber = (typed: string): number => Number(typed.replace(/,/g, ''));

function readDecimal(typed: string): number | null {
  const trimmed = typed.trim();
  if (!DECIMAL_PATTERN.test(trimmed)) return null;
  return (trimmed.split('.')[1]?.length ?? 0) > MAX_DECIMALS ? null : toNumber(trimmed);
}

const hasTooManyDecimals = (typed: string): boolean =>
  DECIMAL_PATTERN.test(typed.trim()) && readDecimal(typed) === null;

export function readTinCount(typed: string): number | null {
  const trimmed = typed.trim();
  if (trimmed === '') return 0;
  if (!WHOLE_PATTERN.test(trimmed)) return null;
  const count = toNumber(trimmed);
  return count <= MAX_TINS ? count : null;
}

export function catalogForItem({ catalogs, canSeeCosts }: PaintCatalogs, itemCode: string): PaintCatalog {
  const code = itemCode.trim();
  const { paints, pieces, settings } = catalogs.find(({ itemCodes }) => itemCodes.includes(code)) ?? catalogs[0];
  return { paints, pieces, settings, canSeeCosts, itemCode: code };
}

export function lookUpPaint({ paints, settings }: PaintList, key: string): { paint: PaintOption | undefined; settings: FormulaSettings } {
  const paint = paints.find((option) => option.key === key);
  return { paint, settings: settingsForFormula(settings, paint?.formulaId) };
}

function tinCountProblem(typedCounts: readonly string[]): string {
  const refused = typedCounts.filter((typed) => readTinCount(typed) === null);
  if (!refused.length) return '';
  return refused.every((typed) => WHOLE_PATTERN.test(typed.trim())) ? 'Type up to 100,000 tins.' : 'type whole tins only.';
}

const startingNumbers = (measurements: readonly Measurement[]): Record<string, string> => Object.fromEntries(
  measurements.flatMap(({ key, startsAt }): Array<[string, string]> => (startsAt === null ? [] : [[key, String(startsAt)]])),
);

export function newPaintRow(id: number, key: string, { measurements, formula }: FormulaSettings): PaintRowDraft {
  return {
    id, key, unit: 'sqft', litres: '', numbers: startingNumbers(measurements),
    sparePercent: wasteText(formula.wastePercent), counts: null, picks: blankPicks(),
  };
}

export function picksFromTins(tins: readonly TinCount[]): PaintTinPick[] {
  const picks = tins.filter((tin) => tin.count > 0).map((tin) => ({ code: tin.code, qty: String(tin.count) }));
  return picks.length ? picks : blankPicks();
}

export function draftFromSaved(saved: SavedPaintLine, takeId: () => number): PaintLineDraft {
  return {
    isCalculated: saved.isCalculated,
    rows: saved.paints.map((paint) => ({
      id: takeId(),
      key: paint.key,
      unit: paint.unit,
      litres: paint.litres === null ? '' : String(paint.litres),
      numbers: Object.fromEntries(Object.entries(paint.numbers).flatMap(([numberKey, amount]): Array<[string, string]> => (
        amount === null ? [] : [[numberKey, String(amount)]]
      ))),
      sparePercent: wasteText(paint.sparePercent),
      counts: paint.tins.length
        ? Object.fromEntries(paint.tins.map((tin): [string, string] => [tin.code, String(tin.count)]))
        : null,
      picks: picksFromTins(paint.tins),
    })),
  };
}

export function changePaint(row: PaintRowDraft, key: string, catalog?: PaintList): PaintRowDraft {
  const changed = { ...row, key, counts: null, picks: blankPicks() };
  if (!catalog) return changed;
  const { measurements, formula } = lookUpPaint(catalog, key).settings;
  if (formula.id === lookUpPaint(catalog, row.key).settings.formula.id) return changed;
  return { ...changed, numbers: { ...startingNumbers(measurements), ...row.numbers }, sparePercent: wasteText(formula.wastePercent) };
}

function hasTypedAmount(row: PaintRowDraft, { measurements }: FormulaSettings): boolean {
  const typed = row.unit === 'L' ? row.litres : row.numbers[measurements.at(0)?.key ?? ''] ?? '';
  return typed.trim() !== '';
}

const dropOutdatedTins = (row: PaintRowDraft, settings: FormulaSettings): PaintRowDraft => (
  hasTypedAmount(row, settings) ? { ...row, counts: null } : row
);

export function changeMeasure(
  row: PaintRowDraft,
  patch: Partial<Pick<PaintRowDraft, 'litres' | 'sparePercent'>>,
  settings: FormulaSettings,
): PaintRowDraft {
  return dropOutdatedTins({ ...row, ...patch }, settings);
}

export function changeNumber(row: PaintRowDraft, numberKey: string, typed: string, settings: FormulaSettings): PaintRowDraft {
  return dropOutdatedTins({ ...row, numbers: { ...row.numbers, [numberKey]: typed } }, settings);
}

export function changeUnit(row: PaintRowDraft, unit: PaintRowDraft['unit'], settings: FormulaSettings): PaintRowDraft {
  if (unit === row.unit) return row;
  const numbers = { ...row.numbers, [settings.measurements.at(0)?.key ?? '']: '' };
  return { ...row, unit, litres: '', numbers, counts: hasTypedAmount(row, settings) ? null : row.counts };
}

function picksFromCounts(counts: Record<string, string>): PaintTinPick[] {
  const picks = Object.entries(counts)
    .filter(([, qty]) => readTinCount(qty) !== 0)
    .map(([code, qty]) => ({ code, qty }));
  return picks.length ? picks : blankPicks();
}

function countsFromPicks(picks: readonly PaintTinPick[]): Record<string, string> | null {
  const entries = picks.flatMap((pick): Array<[string, string]> => (
    pick.code !== null && pick.qty.trim() !== '' ? [[pick.code, pick.qty]] : []
  ));
  return entries.length ? Object.fromEntries(entries) : null;
}

export function switchCalculated(
  draft: PaintLineDraft,
  isCalculated: boolean,
  suggestedFor: (row: PaintRowDraft) => TinCount[] | null,
): PaintLineDraft {
  if (isCalculated === draft.isCalculated) return draft;
  const rows = draft.rows.map((row) => {
    if (isCalculated) return { ...row, counts: countsFromPicks(row.picks) };
    if (row.counts) return { ...row, picks: picksFromCounts(row.counts) };
    return { ...row, picks: picksFromTins(suggestedFor(row) ?? []) };
  });
  return { isCalculated, rows };
}

export const ownUnitOf = (measurement: Measurement | undefined): string => (
  measurement && measurement.unit.toUpperCase() !== 'L' ? measurement.unit : ''
);

export function mainNameOf({ measurements }: Pick<CalculationSettings, 'measurements'>): string {
  const main = measurements.at(0);
  return ownUnitOf(main) || main?.label.toLowerCase() || 'sqft';
}

export function hasMeasure({ unit, litres, numbers }: PaintMeasure, { measurements }: FormulaSettings): boolean {
  if (unit === 'L') return litres !== null;
  return typeof numbers[measurements.at(0)?.key ?? ''] === 'number';
}

const readWaste = (typed: string): number | null => (typed.trim() === '' ? 0 : readDecimal(typed));

function savableNumber(typed: string): number | null {
  const amount = readDecimal(typed);
  return amount !== null && amount <= MAX_NUMBER ? amount : null;
}

function savableMeasure(row: PaintRowDraft, { measurements, formula }: FormulaSettings): PaintMeasure {
  const litres = row.unit === 'L' ? readDecimal(row.litres) : null;
  const sparePercent = readWaste(row.sparePercent);
  return {
    unit: row.unit,
    litres: litres !== null && litres > 0 && litres <= MAX_LITRES ? litres : null,
    numbers: Object.fromEntries(measurements.map(({ key }): [string, number | null] => [key, savableNumber(row.numbers[key] ?? '')])),
    sparePercent: sparePercent !== null && sparePercent <= MAX_WASTE_PERCENT ? sparePercent : formula.wastePercent,
  };
}

const refuse = (field: MeasureField, message: string): Refusal => ({ ok: false, field, message });

const refuseDecimals = (field: MeasureField, boxName: string): Refusal => refuse(field, `${boxName}: use at most 4 decimal places.`);

function litresProblem(typed: string): Refusal | null {
  if (typed.trim() === '') return null;
  if (hasTooManyDecimals(typed)) return refuseDecimals('litres', 'Paint needed');
  const litres = readDecimal(typed);
  if (litres === null || litres <= 0) return refuse('litres', 'Type a number above 0, like 20.');
  return litres > MAX_LITRES ? refuse('litres', 'Type up to 1,000 litres.') : null;
}

function numberProblem(typed: string, { key, label, startsAt }: Measurement, isMain: boolean): Refusal | null {
  if (typed.trim() === '') return null;
  const field: MeasureField = `numbers.${key}`;
  if (hasTooManyDecimals(typed)) return refuseDecimals(field, label);
  const amount = readDecimal(typed);
  const name = label.toLowerCase();
  const example = startsAt ?? (isMain ? EXAMPLE_MAIN_NUMBER : EXAMPLE_OTHER_NUMBER);
  if (amount === null) return refuse(field, `Type the ${name} as a number, like ${example}.`);
  return amount > MAX_NUMBER ? refuse(field, `Type the ${name} from 0 to 1,000,000.`) : null;
}

function wasteProblem(typed: string): Refusal | null {
  if (hasTooManyDecimals(typed)) return refuseDecimals('sparePercent', 'Waste');
  const waste = readWaste(typed);
  if (waste === null) return refuse('sparePercent', 'Type the waste as a number, like 5.');
  return waste > MAX_WASTE_PERCENT ? refuse('sparePercent', 'Type the waste from 0 to 100.') : null;
}

function typedProblem(row: PaintRowDraft, settings: FormulaSettings): Refusal | null {
  if (row.unit === 'L') return litresProblem(row.litres);
  const main = settings.measurements.at(0);
  if (!main || (row.numbers[main.key] ?? '').trim() === '') return null;
  for (const [position, measurement] of settings.measurements.entries()) {
    const problem = numberProblem(row.numbers[measurement.key] ?? '', measurement, position === 0);
    if (problem) return problem;
  }
  return wasteProblem(row.sparePercent);
}

export function measureOf(row: PaintRowDraft, settings: FormulaSettings): MeasureResult {
  return typedProblem(row, settings) ?? { ok: true, measure: savableMeasure(row, settings) };
}

export function coverageProblem(measure: PaintMeasure, paint: PaintOption, settings: FormulaSettings): string {
  if (measure.unit !== 'sqft' || !hasMeasure(measure, settings)) return '';
  const result = solveFormula(settings, measure.numbers, paint.coveragePerLitre, measure.sparePercent);
  if (!result.ok) return result.message;
  return Math.ceil(result.amount * 10 - 1e-9) / 10 > MAX_LITRES ? 'That is over 1,000 litres. Check the numbers.' : '';
}

function calculatedProblem(row: PaintRowDraft, paint: PaintOption, settings: FormulaSettings): string {
  const result = measureOf(row, settings);
  if (!result.ok) return result.message;
  if (row.counts) {
    const problem = tinCountProblem(Object.values(row.counts));
    if (problem) return problem;
    return Object.values(row.counts).some(readTinCount) ? '' : `type the quantity for ${paint.name}, or remove it.`;
  }
  const formulaProblem = coverageProblem(result.measure, paint, settings);
  if (formulaProblem) return formulaProblem;
  if (!hasMeasure(result.measure, settings)) return `type the tins or the ${mainNameOf(settings)} for ${paint.name}, or remove it.`;
  return paint.tins.some((tin) => tin.isPriced) ? '' : `type the tins for ${paint.name}, it has no supplier price yet.`;
}

export function rowProblem(row: PaintRowDraft, isCalculated: boolean, paint: PaintOption | undefined, settings: FormulaSettings): string {
  if (!paint) return 'choose another paint, or remove this one.';
  if (isCalculated) return calculatedProblem(row, paint, settings);
  const problem = tinCountProblem(row.picks.map((pick) => pick.qty));
  if (problem) return problem;
  if (row.picks.some((pick) => pick.code === null)) return `choose the tin size for ${paint.name}, or remove it.`;
  return row.picks.length && row.picks.every((pick) => readTinCount(pick.qty)) ? '' : `type the quantity for ${paint.name}, or remove it.`;
}

export function lineProblem(draft: PaintLineDraft, catalog: PaintList, lineName: string): string {
  for (const row of draft.rows) {
    const { paint, settings } = lookUpPaint(catalog, row.key);
    const problem = rowProblem(row, draft.isCalculated, paint, settings);
    if (problem) return `${lineName}: ${problem}`;
  }
  return '';
}

function typedTins(row: PaintRowDraft, isCalculated: boolean): Array<[string, string]> | null {
  if (isCalculated) return row.counts ? Object.entries(row.counts) : null;
  return row.picks.flatMap((pick): Array<[string, string]> => (pick.code === null ? [] : [[pick.code, pick.qty]]));
}

function tinsToSave(row: PaintRowDraft, isCalculated: boolean, paint: PaintOption | undefined): TinCount[] | null {
  const typed = typedTins(row, isCalculated);
  if (!typed) return null;
  return typed
    .filter(([code]) => !paint || paint.tins.some((tin) => tin.code === code))
    .map(([code, qty]) => ({ code, count: readTinCount(qty) ?? 0 }))
    .filter((tin) => tin.count > 0);
}

export function toSaveRequest(draft: PaintLineDraft, catalog: PaintList): PaintSaveRequest {
  return {
    isCalculated: draft.isCalculated,
    paints: draft.rows.map((row) => {
      const { paint, settings } = lookUpPaint(catalog, row.key);
      return { key: row.key, ...savableMeasure(row, settings), tins: tinsToSave(row, draft.isCalculated, paint) };
    }),
  };
}

function comparableDraft(draft: PaintLineDraft, catalog: PaintList): string {
  const rows = draft.rows.map((row) => {
    const { settings } = lookUpPaint(catalog, row.key);
    const result = measureOf(row, settings);
    const tins = typedTins(row, draft.isCalculated)
      ?.filter(([, qty]) => readTinCount(qty) !== 0)
      .map(([code, qty]) => [code, readTinCount(qty) ?? qty])
      .sort(([leftCode], [rightCode]) => String(leftCode).localeCompare(String(rightCode)));
    const measure = result.ok
      ? result.measure
      : [row.unit, row.litres, settings.measurements.map(({ key }) => row.numbers[key] ?? ''), readWaste(row.sparePercent) ?? row.sparePercent];
    return [row.key, measure, tins ?? null];
  });
  return JSON.stringify([rows.length > 0 && draft.isCalculated, rows]);
}

export function isSameDraft(left: PaintLineDraft, right: PaintLineDraft, catalog: PaintList): boolean {
  return comparableDraft(left, catalog) === comparableDraft(right, catalog);
}
