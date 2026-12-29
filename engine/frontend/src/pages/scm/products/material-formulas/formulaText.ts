import {
  SKU_COVERS_KEY, SKU_COVERS_LABEL, formulaProblem, materialQuantity, measureWork,
  type MaterialFormula, type MeasuredAmount, type Measurement, type MeasurementTotal, type PieceCoverage, type TypedMeasurements,
} from '../../../../vendor/shared/material-formula';

export interface MeasuredWork { measurements: readonly Measurement[]; totals: readonly MeasurementTotal[] }
export interface NamedMeasurement { key: string; name: string; unit: string }

const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/g;
const ROUND_UP_CALL_PATTERN = /roundup\s*\((?:[^()]|\([^()]*\))*\)/gi;
const WHOLE_ARITHMETIC_PATTERN = /^[\d\s+\-*×()]*$/;
const GROUPED_NUMBER_PATTERN = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const SAMPLE_BY_UNIT: Readonly<Record<string, string>> = { sqft: '300', ft: '10', m: '10' };
const FALLBACK_SAMPLE = '10';
const KEY_ID_LENGTH = 8;
const AMOUNT_LIMIT = 1e8;
const amountFormat = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 3 });

export const formatAmount = (amount: number): string => amountFormat.format(amount);
export const withUnit = (name: string, unit: string): string => (unit.trim() ? `${name} (${unit.trim()})` : name);
export const countOf = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;
export const newKey = (prefix: 'number' | 'total' | 'formula'): string => `${prefix.charAt(0)}_${crypto.randomUUID().slice(0, KEY_ID_LENGTH)}`;

export function parseTypedAmount(typedText: string): { amount: number | null; message: string } {
  const trimmedText = typedText.trim();
  if (!trimmedText) return { amount: null, message: '' };
  if (trimmedText.includes(',') && !GROUPED_NUMBER_PATTERN.test(trimmedText)) return { amount: null, message: 'Use a full stop for decimals, like 2.5.' };
  const amount = Number(trimmedText.replaceAll(',', ''));
  if (!Number.isFinite(amount)) return { amount: null, message: 'Type a number, like 24.' };
  if (amount < 0) return { amount: null, message: 'The number cannot be negative.' };
  return amount < AMOUNT_LIMIT ? { amount, message: '' } : { amount: null, message: 'Type a smaller number.' };
}

export const listMeasurementNames = ({ measurements, totals }: MeasuredWork): NamedMeasurement[] => [...measurements, ...totals]
  .map(({ key, label, unit }, position) => ({ key, name: label.trim() || `Measurement ${position + 1}`, unit }));

export const listFormulaNames = (work: MeasuredWork): NamedMeasurement[] => [...listMeasurementNames(work), { key: SKU_COVERS_KEY, name: SKU_COVERS_LABEL, unit: '' }];

export const showStoredFormula = (formula: string, names: readonly NamedMeasurement[]): string => formula
  .replaceAll('*', '×')
  .replace(PLACEHOLDER_PATTERN, (written, key) => {
    const measurement = names.find((candidate) => candidate.key === key);
    return measurement ? `{${measurement.name}}` : written;
  });

export const storeShownFormula = (shownFormula: string, names: readonly NamedMeasurement[]): string => shownFormula
  .replace(PLACEHOLDER_PATTERN, (written, typedName: string) => {
    const measurement = names.find(({ name }) => name.toLowerCase() === typedName.trim().toLowerCase());
    return measurement ? `{${measurement.key}}` : written;
  });

export const listReferencedKeys = (formula: string): string[] => [...new Set([...formula.matchAll(PLACEHOLDER_PATTERN)].map(([, key]) => key))];

export function findFormulaError(formula: string, allowed: readonly NamedMeasurement[], all: readonly NamedMeasurement[] = allowed): string {
  if (!formula.trim()) return `Type a formula, for example ${allowed.length ? `{${allowed[0].name}}` : '300'} / ${allowed.some(({ key }) => key === SKU_COVERS_KEY) ? `{${SKU_COVERS_LABEL}}` : '24'}.`;
  const unknownKey = listReferencedKeys(formula).find((key) => !allowed.some((measurement) => measurement.key === key));
  if (unknownKey !== undefined) {
    const laterMeasurement = all.find(({ key }) => key === unknownKey);
    return laterMeasurement
      ? `{${laterMeasurement.name}} is this total or one further down. Use only the numbers and the totals above.`
      : `{${unknownKey}} is not one of the measurements for this work. Use the buttons under Tap to insert.`;
  }
  return formulaProblem(formula, allowed.map(({ key }) => key)) ?? '';
}

const spellOutRoundUp = (text: string): string => text.replace(/roundup\s*\(/gi, 'round up (');

const isAlreadyWhole = (formula: string): boolean => /roundup/i.test(formula) && WHOLE_ARITHMETIC_PATTERN.test(formula.replace(ROUND_UP_CALL_PATTERN, '1'));

export function describeFormula({ formula, rounding }: MaterialFormula, work: MeasuredWork): string {
  const readableFormula = spellOutRoundUp(showStoredFormula(formula, listFormulaNames(work)).replace(/[{}]/g, ''));
  return rounding === 'up' && !isAlreadyWhole(formula) ? `${readableFormula}, rounded up` : readableFormula;
}

const showWithAmounts = (formula: string, measured: ReadonlyMap<string, MeasuredAmount>): string => spellOutRoundUp(
  formula.trim().replace(PLACEHOLDER_PATTERN, (written, key: string) => {
    const amount = measured.get(key)?.amount;
    return amount === null || amount === undefined ? written : formatAmount(amount);
  }).replace(/\s*[*×]\s*/g, ' × '),
);

export function listMeasurementsBehind(work: MeasuredWork, formula: string): Set<string> {
  const usedKeys = new Set<string>();
  const pendingKeys = listReferencedKeys(formula);
  for (const key of pendingKeys) {
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    const total = work.totals.find((candidate) => candidate.key === key);
    if (total) pendingKeys.push(...listReferencedKeys(total.formula));
  }
  return usedKeys;
}

export const sampleTextOf = ({ startsAt, unit }: Measurement): string => (
  startsAt ? String(startsAt) : SAMPLE_BY_UNIT[unit.trim().toLowerCase()] ?? FALLBACK_SAMPLE
);

export function explainTotal(total: MeasurementTotal, work: MeasuredWork, typed: TypedMeasurements): string | null {
  const measured = measureWork(work.measurements, work.totals, typed);
  const amount = measured.get(total.key)?.amount;
  if (amount === null || amount === undefined) return null;
  return `${showWithAmounts(total.formula, measured)} = ${formatAmount(amount)} ${total.unit.trim()}`.trim();
}

export function explainQuantity(
  materialFormula: MaterialFormula, work: MeasuredWork, typed: TypedMeasurements, coverage: PieceCoverage | null,
): { ok: true; quantity: number; working: string } | { ok: false; message: string } {
  const measured = measureWork(work.measurements, work.totals, typed);
  const result = materialQuantity(materialFormula, measured, null, coverage);
  if (!result.ok) return result;
  const unrounded = materialQuantity({ ...materialFormula, rounding: 'none' }, measured, null, coverage);
  const exactAmount = unrounded.ok ? unrounded.quantity : result.quantity;
  const amounts = coverage ? new Map(measured).set(SKU_COVERS_KEY, { ...coverage, label: SKU_COVERS_LABEL, error: null }) : measured;
  const working = showWithAmounts(materialFormula.formula, amounts);
  return { ok: true, quantity: result.quantity, working: isAlreadyWhole(materialFormula.formula) ? working : `${working} = ${formatAmount(exactAmount)}` };
}
