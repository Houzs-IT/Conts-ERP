import {
  formulaForSubCategory, settingsForFormula, solveFormula,
  type CalculationSettings, type FormulaSettings, type MaterialFormula, type TypedNumbers,
} from '../shared/material-formula';
import { KEY_PATTERN, LIST_MAX_LENGTH, parseJsonText, type Checked } from './material-calculation';

const MIX_KEEP = 12;
const MAX_LITRES = 1000;
const MAX_PAINTS = 50;
const MAX_TIN_SIZES = 50;
const MAX_TIN_COUNT = 100_000;
const MAX_SPARE_PERCENT = 100;
const MAX_AREA = 1e6;
const MAX_KEY_LENGTH = 80;
const SUGGESTED_MIXES = 3;
const LITRE_SIZE = /^(\d+(?:\.\d+)?)\s*L$/i;
const OLDER_PAINT_CODE_PREFIX = 'PNT-';

export type PaintUnit = 'sqft' | 'L';
export interface PaintTin { code: string; litres: number; isPriced: boolean; priceSen: number | null }
export interface PaintOption { key: string; name: string; formulaId: string; coveragePerLitre: number | null; tins: PaintTin[] }
export interface PieceSku { code: string; name: string; subCategory: string; covers: number | null; coversUnit: string | null; priceSen: number | null }
export interface PaintCatalog {
  paints: PaintOption[];
  pieces: PieceSku[];
  canSeeCosts: boolean;
  paintingCodes: string[];
  settings: CalculationSettings;
  rawMaterialCount: number;
}
export interface PaintMeasure { unit: PaintUnit; litres: number | null; numbers: TypedNumbers; sparePercent: number }
export interface TinCount { code: string; count: number }
export interface SavedPaint extends PaintMeasure { key: string; tins: TinCount[] }
export interface PaintCalculation { kind: 'paint'; isCalculated: boolean; paints: SavedPaint[] }
export interface UnlistedTin { code: string; name: string; count: number }
export interface SavedPaintLine { isCalculated: boolean; paints: SavedPaint[]; unlistedTins: UnlistedTin[]; closedBy: string | null }
export type SavedPaintLines = Record<string, SavedPaintLine>;
export interface PaintMix { tins: TinCount[]; litres: number; extraLitres: number; costSen: number | null; moreSen: number | null }
export interface PaintSuggestion {
  litres: number;
  exactLitres: number;
  beforeWasteLitres: number | null;
  coveragePerLitre: number | null;
  hasUnpricedTin: boolean;
  mixes: PaintMix[];
}
export interface PaintSaveRequest {
  isCalculated: boolean;
  paints: Array<PaintMeasure & { key: string; tins: TinCount[] | null }>;
}
export type PaintLitres = Pick<PaintSuggestion, 'litres' | 'exactLitres' | 'beforeWasteLitres' | 'coveragePerLitre'>;

interface PricedSize { litres: number; priceSen: number }
interface Mix { counts: number[]; priceSen: number; steps: number; tinCount: number }

const toStep = (litres: number): number => Math.floor(litres * 10 + 1e-9);
const roundThousandth = (amount: number): number => Math.round(amount * 1000) / 1000;

export function cheapestMixes(neededLitres: number, sizes: readonly PricedSize[], howMany = SUGGESTED_MIXES): number[][] {
  const steps = sizes.map((size) => toStep(size.litres));
  if (!(neededLitres > 0) || neededLitres > MAX_LITRES || !steps.some((step) => step > 0)) return [];
  const target = Math.ceil(neededLitres * 10 - 1e-9);
  const best: Mix[][] = [[{ counts: sizes.map(() => 0), priceSen: 0, steps: 0, tinCount: 0 }]];
  for (let need = 1; need <= target; need += 1) {
    const found = new Map<string, Mix>();
    steps.forEach((step, index) => {
      if (step === 0) return;
      for (const smaller of best[Math.max(0, need - step)]) {
        const counts = smaller.counts.map((count, position) => count + (position === index ? 1 : 0));
        const total = smaller.steps + step;
        const smallestStep = Math.min(...steps.filter((_, position) => counts[position] > 0));
        if (total - smallestStep >= need) continue;
        found.set(counts.join(), { counts, steps: total, priceSen: smaller.priceSen + sizes[index].priceSen, tinCount: smaller.tinCount + 1 });
      }
    });
    best[need] = [...found.values()]
      .sort((left, right) => left.priceSen - right.priceSen || left.tinCount - right.tinCount || left.steps - right.steps)
      .slice(0, MIX_KEEP);
  }
  return best[target].slice(0, howMany).map(({ counts }) => counts);
}

class InvalidPaint extends Error {}
const reject = (message: string): never => { throw new InvalidPaint(message); };

function checked<T>(read: () => T): Checked<T> {
  try {
    return { ok: true, value: read() };
  } catch (failure) {
    if (failure instanceof InvalidPaint) return { ok: false, message: failure.message };
    throw failure;
  }
}

const isRecord = (input: unknown): input is Record<string, unknown> => typeof input === 'object' && input !== null && !Array.isArray(input);

export const formulaIdFor = (formulas: readonly MaterialFormula[], subCategory: string): string =>
  (formulaForSubCategory(formulas, subCategory) ?? formulas[0]).id;

export const litresOfSize = (sizeLabel: string | null): number => Number(LITRE_SIZE.exec(sizeLabel?.trim() ?? '')?.[1] ?? 0);

function readAmount(input: unknown, limit: number, message: string): number | null {
  if (input === null || input === undefined) return null;
  return typeof input === 'number' && input >= 0 && input <= limit ? input : reject(message);
}

function readNumbers(input: unknown): TypedNumbers {
  if (!isRecord(input) || Object.keys(input).length > LIST_MAX_LENGTH) return reject('The numbers could not be read.');
  return Object.fromEntries(Object.entries(input).map(([key, amount]) => (
    KEY_PATTERN.test(key) ? [key, readAmount(amount, MAX_AREA, 'Type each number from 0 to 1,000,000.')] : reject('The numbers could not be read.')
  )));
}

function readMeasure(input: Record<string, unknown>): PaintMeasure {
  const { unit, sparePercent } = input;
  if (unit !== 'sqft' && unit !== 'L') return reject('Choose sqft or L.');
  const litres = readAmount(input.litres, MAX_LITRES, 'Type litres up to 1,000.');
  if (typeof sparePercent !== 'number' || !(sparePercent >= 0 && sparePercent <= MAX_SPARE_PERCENT)) return reject('Type the waste as a number from 0 to 100.');
  return { unit, litres, numbers: readNumbers(input.numbers), sparePercent };
}

export function readPaintMeasure(input: unknown): Checked<PaintMeasure> {
  return checked(() => (isRecord(input) ? readMeasure(input) : reject('The numbers could not be read.')));
}

export const readPaintMeasureQuery = (text: string | undefined): Checked<PaintMeasure> => readPaintMeasure(parseJsonText(text ?? ''));

const numberOrNull = (input: unknown): number | null => (typeof input === 'number' && Number.isFinite(input) ? input : null);

function savedTins(input: unknown): TinCount[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((tin: unknown) => (isRecord(tin) && typeof tin.code === 'string' && typeof tin.count === 'number' ? [{ code: tin.code, count: tin.count }] : []));
}

function savedMeasure(saved: Record<string, unknown>): PaintMeasure {
  const unit = saved.unit === 'L' ? 'L' : 'sqft';
  const sparePercent = numberOrNull(saved.sparePercent) ?? 0;
  if (isRecord(saved.numbers)) {
    const numbers = Object.fromEntries(Object.entries(saved.numbers).map(([key, amount]) => [key, numberOrNull(amount)]));
    return { unit, litres: numberOrNull(saved.litres), numbers, sparePercent };
  }
  if (unit === 'L') return { unit, litres: numberOrNull(saved.need), numbers: {}, sparePercent };
  const numbers = { wall: numberOrNull(saved.need), openings: numberOrNull(saved.openings), coats: numberOrNull(saved.coats) };
  return { unit, litres: null, numbers, sparePercent };
}

export function readPaintCalculation(input: unknown): PaintCalculation | null {
  if (!isRecord(input) || input.kind !== 'paint' || !Array.isArray(input.paints)) return null;
  const paints = input.paints.filter(isRecord).map((saved) => ({ ...savedMeasure(saved), key: String(saved.key), tins: savedTins(saved.tins) }));
  return { kind: 'paint', isCalculated: input.isCalculated === true, paints };
}

const readKey = (input: unknown, what: string): string =>
  typeof input === 'string' && input.length > 0 && input.length <= MAX_KEY_LENGTH ? input : reject(`Pick ${what}.`);

function readTinCounts(input: unknown): TinCount[] | null {
  if (input === null) return null;
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_TIN_SIZES) return reject('Every paint needs at least one tin.');
  return input.map((entry: unknown): TinCount => {
    if (!isRecord(entry)) return reject('The request is not valid.');
    const { count } = entry;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_TIN_COUNT) return reject('Type whole tins only.');
    return { code: readKey(entry.code, 'a tin size'), count };
  });
}

export function readPaintSaveRequest(input: unknown): Checked<PaintSaveRequest> {
  return checked(() => {
    if (!isRecord(input) || typeof input.isCalculated !== 'boolean' || !Array.isArray(input.paints) || input.paints.length > MAX_PAINTS) {
      return reject(`Send the tick and up to ${MAX_PAINTS} paints.`);
    }
    const paints = input.paints.map((entry: unknown) => {
      if (!isRecord(entry)) return reject('The request is not valid.');
      return { ...readMeasure(entry), key: readKey(entry.key, 'a paint'), tins: readTinCounts(entry.tins) };
    });
    return { isCalculated: input.isCalculated, paints };
  });
}

export function paintLitres(measure: PaintMeasure, settings: FormulaSettings, coveragePerLitre: number | null): Checked<PaintLitres> {
  return checked(() => {
    const { unit, litres: typedLitres, numbers, sparePercent } = measure;
    if (unit === 'L') {
      if (typedLitres === null) return reject('Type the litres, or type the tins.');
      if (!(typedLitres > 0)) return reject('Type a number above 0, like 9.');
      return { litres: typedLitres, exactLitres: typedLitres, beforeWasteLitres: null, coveragePerLitre };
    }
    if (typeof numbers[settings.measurements[0].key] !== 'number') return reject('Type the numbers, or type the tins.');
    const solved = solveFormula(settings, numbers, coveragePerLitre, sparePercent);
    if (!solved.ok) return reject(solved.message);
    const litres = Math.ceil(solved.amount * 10 - 1e-9) / 10;
    if (litres > MAX_LITRES) return reject('That is over 1,000 litres. Check the numbers.');
    return { litres, exactLitres: solved.amount, beforeWasteLitres: solved.beforeWaste, coveragePerLitre };
  });
}

const pricedTins = (tins: readonly PaintTin[]): Array<PaintTin & { priceSen: number }> =>
  tins.flatMap((tin) => (tin.priceSen !== null && tin.priceSen > 0 ? [{ ...tin, priceSen: tin.priceSen }] : []));

export function suggestPaint(measure: PaintMeasure, settings: CalculationSettings, paint: PaintOption, canSeeCosts: boolean): Checked<PaintSuggestion> {
  const amount = paintLitres(measure, settingsForFormula(settings, paint.formulaId), paint.coveragePerLitre);
  if (!amount.ok) return amount;
  const priced = pricedTins(paint.tins);
  const mixes = cheapestMixes(amount.value.litres, priced).map((counts) => ({
    tins: priced.flatMap((tin, index) => (counts[index] > 0 ? [{ code: tin.code, count: counts[index] }] : [])),
    litres: roundThousandth(priced.reduce((sum, tin, index) => sum + tin.litres * counts[index], 0)),
    priceSen: priced.reduce((sum, tin, index) => sum + tin.priceSen * counts[index], 0),
  }));
  return {
    ok: true,
    value: {
      ...amount.value,
      hasUnpricedTin: priced.length < paint.tins.length,
      mixes: mixes.map(({ tins, litres, priceSen }) => ({
        tins, litres, extraLitres: roundThousandth(litres - amount.value.litres),
        costSen: canSeeCosts ? priceSen : null, moreSen: canSeeCosts ? priceSen - mixes[0].priceSen : null,
      })),
    },
  };
}

function savedPaintOf(entry: PaintSaveRequest['paints'][number], paint: PaintOption | undefined, settings: CalculationSettings): SavedPaint {
  if (!paint) return reject('That paint is no longer available. Pick it again.');
  if (entry.tins) {
    if (entry.tins.some(({ code }) => !paint.tins.some((tin) => tin.code === code))) return reject(`${paint.name}: that tin size is not sold for this paint. Pick it again.`);
    return { ...entry, tins: entry.tins };
  }
  const suggestion = suggestPaint(entry, settings, paint, false);
  if (!suggestion.ok) return reject(`${paint.name}: ${suggestion.message}`);
  const cheapest = suggestion.value.mixes[0];
  if (!cheapest) return reject(`${paint.name}: no tin has a supplier price. Type the tins.`);
  return { ...entry, tins: cheapest.tins };
}

export function resolvePaintSave(request: PaintSaveRequest, catalog: readonly PaintOption[], settings: CalculationSettings): Checked<PaintCalculation> {
  return checked(() => ({
    kind: 'paint',
    isCalculated: request.isCalculated,
    paints: request.paints.map((entry) => savedPaintOf(entry, catalog.find(({ key }) => key === entry.key), settings)),
  }));
}

export function tinMaterials(paints: readonly SavedPaint[]): Array<{ code: string; qty: number }> {
  const countByCode = new Map<string, number>();
  for (const { code, count } of paints.flatMap((paint) => paint.tins)) countByCode.set(code, (countByCode.get(code) ?? 0) + count);
  return [...countByCode].map(([code, qty]) => ({ code, qty }));
}

export function withoutPaintPrices<Catalog extends Pick<PaintCatalog, 'paints' | 'pieces'>>(catalog: Catalog): Catalog {
  return {
    ...catalog,
    paints: catalog.paints.map((paint) => ({ ...paint, tins: paint.tins.map((tin) => ({ ...tin, priceSen: null })) })),
    pieces: catalog.pieces.map((piece) => ({ ...piece, priceSen: null })),
  };
}

function paintsFromMaterials(materials: ReadonlyArray<{ code: string; qty: number }>, catalog: readonly PaintOption[], settings: CalculationSettings): SavedPaint[] {
  return catalog.flatMap((paint): SavedPaint[] => {
    const tins = materials.filter(({ code }) => paint.tins.some((tin) => tin.code === code)).map(({ code, qty }) => ({ code, count: qty }));
    const sparePercent = settingsForFormula(settings, paint.formulaId).formula.wastePercent;
    return tins.length ? [{ key: paint.key, unit: 'sqft', litres: null, numbers: {}, sparePercent, tins }] : [];
  });
}

function keptPaints(calculation: PaintCalculation, catalog: readonly PaintOption[]): SavedPaint[] {
  return calculation.paints.flatMap((saved) => {
    const paint = catalog.find(({ key }) => key === saved.key);
    const tins = saved.tins.filter(({ code }) => paint?.tins.some((tin) => tin.code === code));
    return tins.length ? [{ ...saved, tins }] : [];
  });
}

interface LineTinSources {
  materials: ReadonlyArray<{ code: string; name: string | null; qty: number }>;
  calculation: PaintCalculation | undefined;
  catalog: readonly PaintOption[];
  tinSizedCodes: ReadonlySet<string>;
  settings: CalculationSettings;
}

export function splitLineTins({ materials, calculation, catalog, tinSizedCodes, settings }: LineTinSources): Pick<SavedPaintLine, 'paints' | 'unlistedTins'> {
  const calculatedPaints = calculation ? keptPaints(calculation, catalog) : [];
  const calculatedCodes = new Set(tinMaterials(calculatedPaints).map(({ code }) => code));
  const paints = [...calculatedPaints, ...paintsFromMaterials(materials.filter(({ code }) => !calculatedCodes.has(code)), catalog, settings)];
  const catalogCodes = new Set(catalog.flatMap((paint) => paint.tins.map(({ code }) => code)));
  const savedTinCodes = new Set(calculation ? tinMaterials(calculation.paints).map(({ code }) => code) : []);
  const unlistedTins = materials
    .filter(({ code }) => !catalogCodes.has(code) && (savedTinCodes.has(code) || tinSizedCodes.has(code) || code.startsWith(OLDER_PAINT_CODE_PREFIX)))
    .map(({ code, name, qty }) => ({ code, name: name ?? code, count: qty }));
  return { paints, unlistedTins };
}
