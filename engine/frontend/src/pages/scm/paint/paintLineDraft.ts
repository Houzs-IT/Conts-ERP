import type {
  PaintLineDraft, PaintMeasure, PaintOption, PaintRowDraft, PaintSaveRequest, PaintTinPick, SavedPaintLine, TinCount,
} from './paintLineTypes';

const DEFAULT_COATS = 2;
const DEFAULT_SPARE_PERCENT = 5;
const MAX_LITRES = 1000;
const MAX_COATS = 20;
const MAX_SPARE_PERCENT = 100;
const MAX_SQFT = 1_000_000;
const MAX_TINS = 100_000;
const MAX_DECIMALS = 4;
const WHOLE_DIGITS = String.raw`(\d+|\d{1,3}(,\d{3})+)`;
const WHOLE_PATTERN = new RegExp(`^${WHOLE_DIGITS}$`);
const DECIMAL_PATTERN = new RegExp(`^(${WHOLE_DIGITS}(\\.\\d*)?|\\.\\d+)$`);

type MeasureField = 'need' | 'openings' | 'coats' | 'sparePercent';
type MeasureResult = { ok: true; measure: PaintMeasure } | { ok: false; message: string; field: MeasureField };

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

function tinCountProblem(typedCounts: readonly string[]): string {
  const refused = typedCounts.filter((typed) => readTinCount(typed) === null);
  if (!refused.length) return '';
  return refused.every((typed) => WHOLE_PATTERN.test(typed.trim())) ? 'Type up to 100,000 tins.' : 'type whole tins only.';
}

export function newPaintRow(id: number, key: string): PaintRowDraft {
  return {
    id, key, need: '', unit: 'sqft', openings: '',
    coats: String(DEFAULT_COATS), sparePercent: String(DEFAULT_SPARE_PERCENT), counts: null, picks: blankPicks(),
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
      need: paint.need === null ? '' : String(paint.need),
      unit: paint.unit,
      openings: paint.openings === null ? '' : String(paint.openings),
      coats: String(paint.coats),
      sparePercent: String(paint.sparePercent),
      counts: paint.tins.length
        ? Object.fromEntries(paint.tins.map((tin): [string, string] => [tin.code, String(tin.count)]))
        : null,
      picks: picksFromTins(paint.tins),
    })),
  };
}

export function changePaint(row: PaintRowDraft, key: string): PaintRowDraft {
  return { ...row, key, counts: null, picks: blankPicks() };
}

export function changeMeasure(
  row: PaintRowDraft,
  patch: Partial<Pick<PaintRowDraft, 'need' | 'unit' | 'openings' | 'coats' | 'sparePercent'>>,
): PaintRowDraft {
  const hasNewUnit = patch.unit !== undefined && patch.unit !== row.unit;
  return { ...row, ...patch, ...(hasNewUnit ? { need: '' } : {}), counts: null };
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
    if (isCalculated) return { ...row, counts: row.need.trim() === '' ? countsFromPicks(row.picks) : null };
    if (row.counts) return { ...row, picks: picksFromCounts(row.counts) };
    return { ...row, picks: picksFromTins(suggestedFor(row) ?? []) };
  });
  return { isCalculated, rows };
}

function savableMeasure(row: PaintRowDraft): PaintMeasure {
  const typedNeed = readDecimal(row.need);
  const maxNeed = row.unit === 'L' ? MAX_LITRES : MAX_SQFT;
  const need = typedNeed !== null && typedNeed > 0 && typedNeed <= maxNeed ? typedNeed : null;
  const openings = row.unit === 'L' ? null : readDecimal(row.openings);
  const coats = readDecimal(row.coats);
  const sparePercent = row.sparePercent.trim() === '' ? 0 : readDecimal(row.sparePercent);
  return {
    need,
    unit: row.unit,
    openings: openings !== null && openings < (need ?? MAX_SQFT) ? openings : null,
    coats: coats !== null && coats > 0 && coats <= MAX_COATS ? coats : DEFAULT_COATS,
    sparePercent: sparePercent !== null && sparePercent <= MAX_SPARE_PERCENT ? sparePercent : DEFAULT_SPARE_PERCENT,
  };
}

export function measureOf(row: PaintRowDraft): MeasureResult {
  const accepted: MeasureResult = { ok: true, measure: savableMeasure(row) };
  const refuse = (field: MeasureField, message: string): MeasureResult => ({ ok: false, field, message });
  const tooPrecise = (field: MeasureField): MeasureResult => refuse(field, 'Use at most 4 decimal places.');
  if (row.need.trim() === '') return accepted;
  const need = readDecimal(row.need);
  if (hasTooManyDecimals(row.need)) return tooPrecise('need');
  if (need === null || need <= 0) return refuse('need', 'Type a number above 0, like 540.');
  if (row.unit === 'L') return need > MAX_LITRES ? refuse('need', 'Type up to 1,000 litres.') : accepted;
  if (need > MAX_SQFT) return refuse('need', 'That area is too large. Check the sqft.');
  const coats = readDecimal(row.coats);
  if (hasTooManyDecimals(row.coats)) return tooPrecise('coats');
  if (coats === null || coats <= 0) return refuse('coats', 'Type the coats.');
  if (coats > MAX_COATS) return refuse('coats', 'Type up to 20 coats.');
  if (hasTooManyDecimals(row.sparePercent)) return tooPrecise('sparePercent');
  const sparePercent = row.sparePercent.trim() === '' ? 0 : readDecimal(row.sparePercent);
  if (sparePercent === null) return refuse('sparePercent', 'Type the spare as a number, like 5.');
  if (sparePercent > MAX_SPARE_PERCENT) return refuse('sparePercent', 'Type the spare from 0 to 100.');
  if (hasTooManyDecimals(row.openings)) return tooPrecise('openings');
  const openings = readDecimal(row.openings);
  if (row.openings.trim() !== '' && openings === null) {
    return refuse('openings', 'Type the doors and windows as a number, like 40.');
  }
  if (openings !== null && openings >= need) return refuse('openings', 'Doors and windows must be smaller than the wall.');
  return accepted;
}

export function coverageProblem({ need, unit, openings, coats, sparePercent }: PaintMeasure, paint: PaintOption): string {
  if (need === null || unit !== 'sqft') return '';
  const coverage = paint.coveragePerLitre;
  if (coverage === null || coverage <= 0) return 'This paint has no coverage yet. Add it on the SKU.';
  const exactLitres = ((need - (openings ?? 0)) / coverage) * coats * (1 + sparePercent / 100);
  return Math.ceil(exactLitres * 10 - 1e-9) / 10 > MAX_LITRES ? 'That is over 1,000 litres. Check the area.' : '';
}

function calculatedProblem(row: PaintRowDraft, paint: PaintOption): string {
  const result = measureOf(row);
  if (!result.ok) return result.message;
  const { need } = result.measure;
  const areaProblem = coverageProblem(result.measure, paint);
  if (areaProblem) return areaProblem;
  if (row.counts) {
    const problem = tinCountProblem(Object.values(row.counts));
    if (problem) return problem;
    return Object.values(row.counts).some(readTinCount) ? '' : `type the quantity for ${paint.name}, or remove it.`;
  }
  if (need === null) return `type the tins or the sqft for ${paint.name}, or remove it.`;
  return paint.tins.some((tin) => tin.isPriced) ? '' : `type the tins for ${paint.name}, it has no supplier price yet.`;
}

export function rowProblem(row: PaintRowDraft, isCalculated: boolean, paint: PaintOption | undefined): string {
  if (!paint) return 'choose another paint, or remove this one.';
  if (isCalculated) return calculatedProblem(row, paint);
  const problem = tinCountProblem(row.picks.map((pick) => pick.qty));
  if (problem) return problem;
  if (row.picks.some((pick) => pick.code === null)) return `choose the tin size for ${paint.name}, or remove it.`;
  return row.picks.length && row.picks.every((pick) => readTinCount(pick.qty)) ? '' : `type the quantity for ${paint.name}, or remove it.`;
}

export function lineProblem(draft: PaintLineDraft, paints: readonly PaintOption[], lineName: string): string {
  for (const row of draft.rows) {
    const problem = rowProblem(row, draft.isCalculated, paints.find((paint) => paint.key === row.key));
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

export function toSaveRequest(draft: PaintLineDraft, paints: readonly PaintOption[]): PaintSaveRequest {
  return {
    isCalculated: draft.isCalculated,
    paints: draft.rows.map((row) => {
      const paint = paints.find((option) => option.key === row.key);
      return { key: row.key, ...savableMeasure(row), tins: tinsToSave(row, draft.isCalculated, paint) };
    }),
  };
}

function comparableDraft(draft: PaintLineDraft): string {
  const rows = draft.rows.map((row) => {
    const result = measureOf(row);
    const tins = typedTins(row, draft.isCalculated)
      ?.filter(([, qty]) => readTinCount(qty) !== 0)
      .map(([code, qty]) => [code, readTinCount(qty) ?? qty])
      .sort(([leftCode], [rightCode]) => String(leftCode).localeCompare(String(rightCode)));
    const measure = result.ok ? result.measure : [row.need, row.unit, row.openings, row.coats, row.sparePercent];
    return [row.key, measure, tins ?? null];
  });
  return JSON.stringify([draft.isCalculated, rows]);
}

export function isSameDraft(left: PaintLineDraft, right: PaintLineDraft): boolean {
  return comparableDraft(left) === comparableDraft(right);
}
