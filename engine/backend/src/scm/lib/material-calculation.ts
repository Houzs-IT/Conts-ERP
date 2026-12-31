import {
  MAX_FORMULA_LENGTH, MAX_WASTE_PERCENT, formulaProblem, repeatedMaterial,
  type CalculationSettings, type MaterialCalculation, type MaterialFormula, type Measurement,
} from '../shared/material-formula';

const NAME_MAX_LENGTH = 60;
const UNIT_MAX_LENGTH = 12;
export const LIST_MAX_LENGTH = 200;
const MATERIALS_MAX_LENGTH = 5000;
const MAX_STARTS_AT = 1_000_000;
const MAX_DECIMALS = 4;
export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
// SKU ids are text ('mfg-...'), so a material or work id is not always a UUID.
const ID_PATTERN = /^[^\s\0]{1,80}$/;

export type NameOfMaterial = (materialId: string) => string;

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

class InvalidInput extends Error {}
const reject = (message: string): never => { throw new InvalidInput(message); };

function checked<T>(read: () => T): Checked<T> {
  try {
    return { ok: true, value: read() };
  } catch (failure) {
    if (failure instanceof InvalidInput) return { ok: false, message: failure.message };
    throw failure;
  }
}

const isRecord = (input: unknown): input is Record<string, unknown> => typeof input === 'object' && input !== null && !Array.isArray(input);

export function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (failure) {
    if (failure instanceof SyntaxError) return undefined;
    throw failure;
  }
}

function readRecords(input: unknown, what: string): Array<Record<string, unknown>> {
  if (!Array.isArray(input) || input.length > LIST_MAX_LENGTH || !input.every(isRecord)) return reject(`Send ${what} as a list of up to ${LIST_MAX_LENGTH}.`);
  return input;
}

function readText(input: unknown, what: string, maxLength: number): string {
  const text = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  return text && text.length <= maxLength && !text.includes('\0') ? text : reject(`Type ${what} of up to ${maxLength} characters.`);
}

function readKey(input: unknown, what: string): string {
  return typeof input === 'string' && KEY_PATTERN.test(input) ? input : reject(`A ${what} key needs small letters, numbers and _ only.`);
}

const findRepeated = (texts: readonly string[]): string | undefined => texts.find((text, index) => texts.indexOf(text) !== index);

function rejectRepeated(texts: readonly string[], explain: (repeated: string) => string): void {
  const repeated = findRepeated(texts);
  if (repeated !== undefined) reject(explain(repeated));
}

const isWithin = (amount: number, max: number): boolean => amount >= 0 && amount <= max && Number(amount.toFixed(MAX_DECIMALS)) === amount;

function readStartsAt(input: unknown, label: string): number | null {
  if (input === null || input === undefined) return null;
  return typeof input === 'number' && isWithin(input, MAX_STARTS_AT) ? input : reject(`${label}: Default must be from 0 to 1,000,000, with up to ${MAX_DECIMALS} decimal places.`);
}

function readMeasurements(input: unknown): Measurement[] {
  const measurements = readRecords(input, 'the inputs').map((entry): Measurement => {
    const label = readText(entry.label, 'a name for each input', NAME_MAX_LENGTH);
    const unit = entry.unit === '' || entry.unit === undefined ? '' : readText(entry.unit, `a unit for ${label}`, UNIT_MAX_LENGTH);
    return { key: readKey(entry.key, 'input'), label, unit, startsAt: readStartsAt(entry.startsAt, label) };
  });
  if (measurements.length === 0) return reject('Add at least one input.');
  const braced = measurements.find(({ label }) => /[{}]/.test(label));
  if (braced) return reject(`${braced.label}: take { and } out of the name.`);
  rejectRepeated(measurements.map(({ key }) => key), (key) => `The key ${key} is used twice.`);
  rejectRepeated(measurements.map(({ label }) => label.toLowerCase()), (label) => `The name "${label}" is used twice.`);
  return measurements;
}

function readMaterialIds(input: unknown): string[] {
  const isId = (id: unknown): id is string => typeof id === 'string' && ID_PATTERN.test(id);
  if (!Array.isArray(input) || input.length > MATERIALS_MAX_LENGTH || !input.every(isId)) return reject(`Send the raw materials as a list of up to ${MATERIALS_MAX_LENGTH}.`);
  return input;
}

function readSubCategories(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > LIST_MAX_LENGTH || !input.every((code): code is string => typeof code === 'string' && ID_PATTERN.test(code))) return reject(`Send the sub-categories as a list of up to ${LIST_MAX_LENGTH}.`);
  rejectRepeated(input, (code) => `The sub-category ${code} is picked twice.`);
  return input;
}

function readFormulaText(input: unknown, measurements: readonly Measurement[]): string {
  const text = typeof input === 'string' ? input.trim() : '';
  const problem = formulaProblem(text, measurements);
  return problem ? reject(problem) : text;
}

const readWastePercent = (input: unknown): number =>
  typeof input === 'number' && isWithin(input, MAX_WASTE_PERCENT) ? input : reject(`Type the waste as a number from 0 to ${MAX_WASTE_PERCENT}, with up to ${MAX_DECIMALS} decimal places.`);

function readFormula(entry: Record<string, unknown>, measurements: readonly Measurement[]): MaterialFormula {
  return { id: readKey(entry.id, 'formula'), text: readFormulaText(entry.text, measurements), subCategories: readSubCategories(entry.subCategories), materialIds: readMaterialIds(entry.materialIds), wastePercent: readWastePercent(entry.wastePercent) };
}

function readFormulas(input: unknown, measurements: readonly Measurement[], nameOf: NameOfMaterial): MaterialFormula[] {
  const formulas = readRecords(input, 'the formulas').map((entry) => readFormula(entry, measurements));
  if (formulas.length === 0) return reject('Add at least one formula.');
  rejectRepeated(formulas.map(({ id }) => id), (id) => `The formula key ${id} is used twice.`);
  const repeated = repeatedMaterial(formulas);
  return repeated === undefined ? formulas : reject(`${nameOf(repeated)} is picked twice. Keep it in one formula.`);
}

const unnamedMaterial: NameOfMaterial = () => 'A raw material';

export function readMaterialCalculation(input: unknown, nameOf = unnamedMaterial): Checked<MaterialCalculation> {
  return checked(() => {
    if (!isRecord(input)) return reject('The request is not valid.');
    const { workSkuId } = input;
    if (typeof workSkuId !== 'string' || !ID_PATTERN.test(workSkuId)) return reject('Pick a work SKU.');
    const measurements = readMeasurements(input.measurements);
    const formulas = readFormulas(input.formulas, measurements, nameOf);
    if (formulas.length > 1) return reject('Send one formula. Add another calculation for a different one.');
    if (formulas.some(({ subCategories, materialIds }) => subCategories.length + materialIds.length === 0)) return reject('Pick at least one raw material.');
    return { workSkuId, measurements, formulas };
  });
}

const readDraftText = (input: unknown, maxLength: number): string =>
  typeof input === 'string' && input.length <= maxLength && !input.includes('\0') ? input.trim() : reject(`Keep each text within ${maxLength} characters.`);

export function readDraftCalculation(input: unknown): Checked<MaterialCalculation> {
  return checked(() => {
    if (!isRecord(input)) return reject('The request is not valid.');
    const { workSkuId } = input;
    if (typeof workSkuId !== 'string' || !ID_PATTERN.test(workSkuId)) return reject('Pick a work SKU.');
    const measurements = readRecords(input.measurements, 'the inputs').map((entry): Measurement => {
      const label = readDraftText(entry.label, NAME_MAX_LENGTH);
      return { key: readKey(entry.key, 'input'), label, unit: readDraftText(entry.unit, UNIT_MAX_LENGTH), startsAt: readStartsAt(entry.startsAt, label) };
    });
    const [entry, ...extra] = readRecords(input.formulas, 'the formulas');
    if (!isRecord(entry) || extra.length > 0) return reject('Send one formula. Add another calculation for a different one.');
    return {
      workSkuId, measurements, formulas: [{
        id: readKey(entry.id, 'formula'), text: readDraftText(entry.text, MAX_FORMULA_LENGTH), subCategories: readSubCategories(entry.subCategories),
        materialIds: readMaterialIds(entry.materialIds), wastePercent: readWastePercent(entry.wastePercent), isDraft: true,
      }],
    };
  });
}

export function readCalculationSettings(input: unknown): Checked<CalculationSettings> {
  return checked(() => {
    if (!isRecord(input)) return reject('The unsaved settings could not be read.');
    const measurements = readMeasurements(input.measurements);
    return { measurements, formulas: readFormulas(input.formulas, measurements, unnamedMaterial) };
  });
}

export const readDraftQuery = (text: string | undefined): Checked<CalculationSettings | null> => (
  text === undefined ? { ok: true, value: null } : readCalculationSettings(parseJsonText(text))
);

const textsOf = (input: unknown): string[] => (Array.isArray(input) ? input.filter((text): text is string => typeof text === 'string') : []);

export function readStoredMeasurements(input: unknown): Measurement[] {
  if (!Array.isArray(input)) return [];
  return input.filter(isRecord).flatMap(({ key, label, unit, startsAt }): Measurement[] => (
    typeof key === 'string' && typeof label === 'string'
      ? [{ key, label, unit: typeof unit === 'string' ? unit : '', startsAt: typeof startsAt === 'number' ? startsAt : null }]
      : []
  ));
}

const OLD_COVERAGE_KEY = 'sku_covers';
const OLD_COVERAGE_NAME = 'SKU covers';
const OLD_COVERAGE_PATTERN = /\{\s*sku covers\s*\}/gi;
const COVERAGE_INPUT: Measurement = { key: 'coverage', label: 'Coverage', unit: 'sqft/L', startsAt: 90 };

// The previous shape was worked strictly left to right, so an open + or - is bracketed before a * or / to keep its number.
function textFromParts(parts: readonly unknown[], measurements: readonly Measurement[]): string {
  let text = '';
  let hasOpenSum = false;
  for (const { sign, key } of parts.filter(isRecord)) {
    const label = key === OLD_COVERAGE_KEY ? OLD_COVERAGE_NAME : measurements.find((measurement) => measurement.key === key)?.label ?? String(key);
    if (!text) {
      text = `{${label}}`;
      continue;
    }
    const isSum = sign === '+' || sign === '-';
    if (!isSum && hasOpenSum) text = `(${text})`;
    hasOpenSum = isSum;
    text = `${text} ${String(sign)} {${label}}`;
  }
  return text;
}

export function upgradeFormulas(input: unknown, measurements: readonly Measurement[]): MaterialFormula[] {
  if (!Array.isArray(input)) return [];
  return input.filter(isRecord).flatMap((entry): MaterialFormula[] => {
    const { id, text, parts } = entry;
    if (typeof id !== 'string' || (typeof text !== 'string' && !Array.isArray(parts))) return [];
    return [{
      id, text: typeof text === 'string' ? text : textFromParts(Array.isArray(parts) ? parts : [], measurements),
      subCategories: textsOf(entry.subCategories), materialIds: textsOf(entry.materialIds), wastePercent: typeof entry.wastePercent === 'number' ? entry.wastePercent : 0,
      ...(entry.isDraft === true ? { isDraft: true } : {}),
    }];
  });
}

export function withCoverageInput({ measurements, formulas }: CalculationSettings): CalculationSettings {
  const hasOldName = formulas.some(({ text }) => text.search(OLD_COVERAGE_PATTERN) >= 0);
  if (!hasOldName || measurements.some(({ label }) => label.toLowerCase() === OLD_COVERAGE_NAME.toLowerCase())) return { measurements, formulas };
  const own = measurements.find(({ key, label }) => key === COVERAGE_INPUT.key || label.toLowerCase() === COVERAGE_INPUT.label.toLowerCase());
  const { label } = own ?? COVERAGE_INPUT;
  return {
    measurements: own ? measurements : [...measurements, COVERAGE_INPUT],
    formulas: formulas.map((formula) => ({ ...formula, text: formula.text.replace(OLD_COVERAGE_PATTERN, () => `{${label}}`) })),
  };
}

export function withoutClaimed(formula: MaterialFormula, claimed: MaterialFormula): MaterialFormula {
  const claimedCodes = new Set(claimed.subCategories);
  const claimedIds = new Set(claimed.materialIds);
  return {
    ...formula,
    subCategories: formula.subCategories.filter((code) => !claimedCodes.has(code)),
    materialIds: formula.materialIds.filter((id) => !claimedIds.has(id)),
  };
}

export const DEFAULT_PAINTING_FORMULA_ID = 'paint';

export const defaultPainting = (): CalculationSettings => ({
  measurements: [
    { key: 'wall', label: 'Wall', unit: 'sqft', startsAt: null },
    { key: 'openings', label: 'Doors and windows', unit: 'sqft', startsAt: null },
    { key: 'coats', label: 'Coats', unit: '', startsAt: 2 },
    COVERAGE_INPUT,
  ],
  formulas: [{
    id: DEFAULT_PAINTING_FORMULA_ID, text: `({Wall} - {Doors and windows}) * {Coats} / {${COVERAGE_INPUT.label}}`,
    subCategories: ['PAINT_SEALANT'], materialIds: [], wastePercent: 0,
  }],
});
