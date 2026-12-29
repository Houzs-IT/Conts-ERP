import {
  FORMULA_SIGNS, MAX_WASTE_PERCENT, SKU_COVERS_KEY, SKU_COVERS_LABEL, formulaProblem, repeatedRawSubCategory,
  type CalculationSettings, type FormulaPart, type MaterialCalculation, type MaterialFormula, type Measurement,
} from '../shared/material-formula';

const NAME_MAX_LENGTH = 60;
const UNIT_MAX_LENGTH = 12;
export const LIST_MAX_LENGTH = 200;
const MAX_STARTS_AT = 1_000_000;
const MAX_DECIMALS = 4;
export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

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

function readCodes(input: unknown, what: string): string[] {
  if (!Array.isArray(input) || input.length > LIST_MAX_LENGTH) return reject(`Send the ${what} sub-categories as a list of up to ${LIST_MAX_LENGTH}.`);
  const codes = input.map((code) => readText(code, `a ${what} sub-category code`, NAME_MAX_LENGTH));
  rejectRepeated(codes, () => `The same ${what} sub-category is picked twice.`);
  return codes;
}

const isWithin = (amount: number, max: number): boolean => amount >= 0 && amount <= max && Number(amount.toFixed(MAX_DECIMALS)) === amount;

function readStartsAt(input: unknown, label: string): number | null {
  if (input === null || input === undefined) return null;
  return typeof input === 'number' && isWithin(input, MAX_STARTS_AT) ? input : reject(`${label}: Starts at must be from 0 to 1,000,000, with up to ${MAX_DECIMALS} decimal places.`);
}

function readMeasurements(input: unknown): Measurement[] {
  const measurements = readRecords(input, 'the numbers staff type').map((entry): Measurement => {
    const label = readText(entry.label, 'a name for each number', NAME_MAX_LENGTH);
    const unit = entry.unit === '' || entry.unit === undefined ? '' : readText(entry.unit, `a unit for ${label}`, UNIT_MAX_LENGTH);
    return { key: readKey(entry.key, 'number'), label, unit, startsAt: readStartsAt(entry.startsAt, label) };
  });
  if (measurements.length === 0) return reject('Add at least one number that staff type.');
  if (measurements.some(({ key, label }) => key === SKU_COVERS_KEY || label.toLowerCase() === SKU_COVERS_LABEL.toLowerCase())) return reject(`"${SKU_COVERS_LABEL}" comes from the SKU. Use another name.`);
  rejectRepeated(measurements.map(({ key }) => key), (key) => `The key ${key} is used twice.`);
  rejectRepeated(measurements.map(({ label }) => label.toLowerCase()), (label) => `The name "${label}" is used twice.`);
  return measurements;
}

function readParts(input: unknown, measurementKeys: readonly string[]): FormulaPart[] {
  const parts = readRecords(input, 'the formula').map((part): FormulaPart => {
    const sign = FORMULA_SIGNS.find((candidate) => candidate === part.sign) ?? reject('The formula has a sign that is not +, -, * or /.');
    return typeof part.key === 'string' ? { sign, key: part.key } : reject('Pick a number for every part of the formula.');
  });
  const problem = formulaProblem(parts, measurementKeys);
  if (problem) return reject(problem);
  return parts[0].sign === '+' ? parts : reject('The formula must start with a plus.');
}

function readFormula(entry: Record<string, unknown>, measurements: readonly Measurement[]): MaterialFormula {
  const { wastePercent } = entry;
  if (typeof wastePercent !== 'number' || !isWithin(wastePercent, MAX_WASTE_PERCENT)) return reject(`Type the waste as a number from 0 to ${MAX_WASTE_PERCENT}, with up to ${MAX_DECIMALS} decimal places.`);
  return {
    id: readKey(entry.id, 'formula'), subCategories: readCodes(entry.subCategories, 'raw material'),
    parts: readParts(entry.parts, measurements.map(({ key }) => key)), wastePercent,
  };
}

function readFormulas(input: unknown, measurements: readonly Measurement[]): MaterialFormula[] {
  const formulas = readRecords(input, 'the formulas').map((entry) => readFormula(entry, measurements));
  if (formulas.length === 0) return reject('Add at least one formula.');
  rejectRepeated(formulas.map(({ id }) => id), (id) => `The formula key ${id} is used twice.`);
  const shared = repeatedRawSubCategory(formulas);
  return shared === undefined ? formulas : reject(`The raw material sub-category ${shared} is in two formulas. Keep it in one.`);
}

export function readMaterialCalculation(input: unknown): Checked<MaterialCalculation> {
  return checked(() => {
    if (!isRecord(input)) return reject('The request is not valid.');
    const name = readText(input.name, 'a name', NAME_MAX_LENGTH);
    const subCategories = readCodes(input.subCategories, 'work');
    if (subCategories.length === 0) return reject('Pick at least one work sub-category.');
    const measurements = readMeasurements(input.measurements);
    const formulas = readFormulas(input.formulas, measurements);
    if (formulas.some((formula) => formula.subCategories.length === 0)) return reject('Pick at least one raw material sub-category for every formula.');
    return { name, subCategories, measurements, formulas };
  });
}

export function readCalculationSettings(input: unknown): Checked<CalculationSettings> {
  return checked(() => {
    if (!isRecord(input)) return reject('The unsaved settings could not be read.');
    const measurements = readMeasurements(input.measurements);
    return { measurements, formulas: readFormulas(input.formulas, measurements) };
  });
}

export const readDraftQuery = (text: string | undefined): Checked<CalculationSettings | null> => (
  text === undefined ? { ok: true, value: null } : readCalculationSettings(parseJsonText(text))
);
