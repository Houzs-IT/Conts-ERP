import type { Checked } from './material-calculation';

const MIX_KEEP = 12;
const MAX_LITRES = 1000;
const MAX_PAINTS = 50;
const MAX_TIN_SIZES = 50;
const MAX_TIN_COUNT = 100_000;
const MAX_COATS = 20;
const MAX_SPARE_PERCENT = 100;
const MAX_AREA = 1e6;
const MAX_KEY_LENGTH = 80;
const SUGGESTED_MIXES = 3;

export type PaintUnit = 'sqft' | 'L';
export interface PaintTin { code: string; litres: number; isPriced: boolean; priceSen: number | null }
export interface PaintOption { key: string; name: string; coveragePerLitre: number | null; tins: PaintTin[] }
export interface PaintCatalog { paints: PaintOption[]; canSeeCosts: boolean }
export interface PaintMeasure { need: number | null; unit: PaintUnit; openings: number | null; coats: number; sparePercent: number }
export interface TinCount { code: string; count: number }
export interface SavedPaint extends PaintMeasure { key: string; tins: TinCount[] }
export interface PaintCalculation { kind: 'paint'; isCalculated: boolean; paints: SavedPaint[] }
export interface UnlistedTin { code: string; name: string; count: number }
export interface SavedPaintLine { isCalculated: boolean; paints: SavedPaint[]; unlistedTins: UnlistedTin[]; closedBy: string | null }
export type SavedPaintLines = Record<string, SavedPaintLine>;
export interface PaintMix { tins: TinCount[]; litres: number; extraLitres: number; costSen: number | null; moreSen: number | null }
export interface PaintSuggestion {
  litres: number;
  paintedSqft: number | null;
  coveragePerLitre: number | null;
  oneCoatLitres: number | null;
  allCoatsLitres: number | null;
  exactLitres: number;
  hasUnpricedTin: boolean;
  mixes: PaintMix[];
}
export interface PaintSaveRequest {
  isCalculated: boolean;
  paints: Array<PaintMeasure & { key: string; tins: TinCount[] | null }>;
}
export type PaintLitres = Pick<PaintSuggestion, 'litres' | 'paintedSqft' | 'coveragePerLitre' | 'oneCoatLitres' | 'allCoatsLitres' | 'exactLitres'>;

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

export const isPaintCalculation = (input: unknown): input is PaintCalculation => isRecord(input) && input.kind === 'paint' && Array.isArray(input.paints);

function readArea(input: unknown, message: string): number | null {
  if (input === null || input === undefined) return null;
  return typeof input === 'number' && input >= 0 && input <= MAX_AREA ? input : reject(message);
}

function readMeasure(input: Record<string, unknown>): PaintMeasure {
  const { unit, coats, sparePercent } = input;
  if (unit !== 'sqft' && unit !== 'L') return reject('Choose sqft or L.');
  const need = readArea(input.need, 'Type a number above 0, like 540.');
  const openings = readArea(input.openings, 'Type the doors and windows as a number, like 40.');
  if (typeof coats !== 'number' || !(coats > 0 && coats <= MAX_COATS)) return reject('Type the coats.');
  if (typeof sparePercent !== 'number' || !(sparePercent >= 0 && sparePercent <= MAX_SPARE_PERCENT)) return reject('Type the spare as a number, like 5.');
  if (unit === 'sqft' && need !== null && openings !== null && openings > 0 && openings >= need) return reject('Doors and windows must be smaller than the wall.');
  return { need, unit, openings, coats, sparePercent };
}

export function readPaintMeasure(input: Record<string, unknown>): Checked<PaintMeasure> {
  return checked(() => readMeasure(input));
}

export function readPaintMeasureQuery(query: Record<string, string | undefined>): Checked<PaintMeasure> {
  const numberOf = (text: string | undefined): number | null => (text === undefined || text.trim() === '' ? null : Number(text));
  return readPaintMeasure({
    need: numberOf(query.need), unit: query.unit, openings: numberOf(query.openings),
    coats: numberOf(query.coats), sparePercent: numberOf(query.sparePercent),
  });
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

export function paintLitres(measure: PaintMeasure, coveragePerLitre: number | null): Checked<PaintLitres> {
  return checked(() => {
    const { need, unit, coats, sparePercent } = measure;
    if (need === null) return reject(unit === 'L' ? 'Type the litres.' : 'Type the sqft.');
    if (!(need > 0)) return reject('Type a number above 0, like 540.');
    if (unit === 'L') {
      if (need > MAX_LITRES) return reject('Type up to 1,000 litres.');
      return { litres: need, paintedSqft: null, coveragePerLitre, oneCoatLitres: null, allCoatsLitres: null, exactLitres: need };
    }
    if (coveragePerLitre === null || !(coveragePerLitre > 0)) return reject('This paint has no coverage yet. Add it on the SKU.');
    const openings = measure.openings ?? 0;
    if (openings >= need) return reject('Doors and windows must be smaller than the wall.');
    const paintedSqft = need - openings;
    const oneCoatLitres = paintedSqft / coveragePerLitre;
    const allCoatsLitres = oneCoatLitres * coats;
    const exactLitres = allCoatsLitres * (1 + sparePercent / 100);
    const litres = Math.ceil(exactLitres * 10 - 1e-9) / 10;
    if (litres > MAX_LITRES) return reject('That is over 1,000 litres. Check the area.');
    return { litres, paintedSqft, coveragePerLitre, oneCoatLitres, allCoatsLitres, exactLitres };
  });
}

const pricedTins = (tins: readonly PaintTin[]): Array<PaintTin & { priceSen: number }> =>
  tins.flatMap((tin) => (tin.priceSen !== null && tin.priceSen > 0 ? [{ ...tin, priceSen: tin.priceSen }] : []));

export function suggestPaint(measure: PaintMeasure, paint: PaintOption, canSeeCosts: boolean): Checked<PaintSuggestion> {
  const amount = paintLitres(measure, paint.coveragePerLitre);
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

function savedPaintOf(entry: PaintSaveRequest['paints'][number], paint: PaintOption | undefined): SavedPaint {
  if (!paint) return reject('That paint is no longer available. Pick it again.');
  if (entry.tins) {
    if (entry.tins.some(({ code }) => !paint.tins.some((tin) => tin.code === code))) return reject(`${paint.name}: that tin size is not sold for this paint. Pick it again.`);
    return { ...entry, tins: entry.tins };
  }
  if (entry.need === null) return reject(`${paint.name}: Type the ${entry.unit === 'L' ? 'litres' : 'sqft'}, or type the tins.`);
  const suggestion = suggestPaint(entry, paint, false);
  if (!suggestion.ok) return reject(`${paint.name}: ${suggestion.message}`);
  const cheapest = suggestion.value.mixes[0];
  if (!cheapest) return reject(`${paint.name}: no tin has a supplier price. Type the tins.`);
  return { ...entry, tins: cheapest.tins };
}

export function resolvePaintSave(request: PaintSaveRequest, catalog: readonly PaintOption[]): Checked<PaintCalculation> {
  return checked(() => ({
    kind: 'paint',
    isCalculated: request.isCalculated,
    paints: request.paints.map((entry) => savedPaintOf(entry, catalog.find(({ key }) => key === entry.key))),
  }));
}

export function tinMaterials(paints: readonly SavedPaint[]): Array<{ code: string; qty: number }> {
  const countByCode = new Map<string, number>();
  for (const { code, count } of paints.flatMap((paint) => paint.tins)) countByCode.set(code, (countByCode.get(code) ?? 0) + count);
  return [...countByCode].map(([code, qty]) => ({ code, qty }));
}
