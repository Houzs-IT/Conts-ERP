import {
  SKU_COVERS_KEY, SKU_COVERS_LABEL, formulaProblem, materialQuantity, measureWork,
  type MaterialFormula, type MaterialQuantity, type Measurement, type MeasurementTotal, type PieceCoverage,
} from '../shared/material-formula';

const NAME_MAX_LENGTH = 60;
const UNIT_MAX_LENGTH = 12;
const LIST_MAX_LENGTH = 200;
const QUANTITY_LIMIT = 1e8;
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export interface MaterialCalculation {
  name: string;
  subCategories: string[];
  startsCalculated: boolean;
  measurements: Measurement[];
  totals: MeasurementTotal[];
  formulas: MaterialFormula[];
}
export interface SavedMaterialCalculation extends MaterialCalculation { id: string; version: number }

export interface LineMaterialRow { code: string; ownAmount: number | null; handQuantity: number | null }
export interface LineCalculationRequest {
  calculationId: string;
  isCalculated: boolean;
  shouldRecalculate: boolean;
  typedMeasurements: Record<string, number | null>;
  rows: LineMaterialRow[];
}
export interface LineCalculation {
  calculationId: string;
  name: string;
  isCalculated: boolean;
  measurements: Measurement[];
  totals: MeasurementTotal[];
  typedMeasurements: Record<string, number | null>;
  rows: Array<LineMaterialRow & { formula: MaterialFormula | null; coverage: PieceCoverage | null; calculatedQuantity: number | null }>;
}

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

function readRecords(input: unknown, what: string): Array<Record<string, unknown>> {
  if (!Array.isArray(input) || input.length > LIST_MAX_LENGTH || !input.every(isRecord)) return reject(`Send ${what} as a list of up to ${LIST_MAX_LENGTH}.`);
  return input;
}

function readText(input: unknown, what: string, maxLength: number): string {
  const text = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  return text && text.length <= maxLength && !text.includes('\0') ? text : reject(`Type ${what} of up to ${maxLength} characters.`);
}

function readKey(input: unknown): string {
  return typeof input === 'string' && KEY_PATTERN.test(input) ? input : reject('A measurement key needs small letters, numbers and _ only.');
}

function readCodes(input: unknown, what: string): string[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > LIST_MAX_LENGTH) return reject(`Pick at least one ${what}.`);
  const codes = input.map((code) => readText(code, `the ${what} code`, NAME_MAX_LENGTH));
  return findRepeated(codes) ? reject(`The same ${what} is picked twice.`) : codes;
}

function readAmount(input: unknown, label: string): number | null {
  if (input === null || input === undefined) return null;
  return typeof input === 'number' && input >= 0 && input < QUANTITY_LIMIT ? input : reject(`${label} must be a number from 0 up.`);
}

const findRepeated = (texts: readonly string[]): string | undefined => texts.find((text, index) => texts.indexOf(text) !== index);

function checkFormula(formula: unknown, label: string, allowedKeys: readonly string[]): string {
  const text = typeof formula === 'string' ? formula.trim() : '';
  const problem = formulaProblem(text, allowedKeys);
  return problem ? reject(`${label}: ${problem}`) : text;
}

function readTotals(input: unknown, measurementKeys: readonly string[]): MeasurementTotal[] {
  const keysSoFar = [...measurementKeys];
  return readRecords(input, 'the totals').map((total) => {
    const label = readText(total.label, 'a total name', NAME_MAX_LENGTH);
    const formula = checkFormula(total.formula, label, keysSoFar);
    const key = readKey(total.key);
    keysSoFar.push(key);
    return { key, label, unit: readUnit(total.unit), formula };
  });
}

const readUnit = (unit: unknown): string => (unit === '' || unit === undefined ? '' : readText(unit, 'a unit', UNIT_MAX_LENGTH));

function readFormula(entry: Record<string, unknown>, keys: readonly string[]): MaterialFormula {
  const name = readText(entry.name, 'a formula name', NAME_MAX_LENGTH);
  const basedOn = readKey(entry.basedOn);
  if (!keys.includes(basedOn)) return reject(`${name}: pick the measurement it is based on.`);
  const formula = checkFormula(entry.formula, name, [...keys, SKU_COVERS_KEY]);
  if (!formula.includes(`{${basedOn}}`)) return reject(`${name}: use the measurement it is based on in the formula.`);
  if (entry.rounding !== 'up' && entry.rounding !== 'none') return reject(`${name}: choose round up or keep decimals.`);
  return {
    id: readKey(entry.id), name, skuCodes: readCodes(entry.skuCodes, 'raw material'), basedOn,
    formula, rounding: entry.rounding,
  };
}

function rejectRepeated(texts: readonly string[], explain: (repeated: string) => string): void {
  const repeated = findRepeated(texts);
  if (repeated !== undefined) reject(explain(repeated));
}

export function readMaterialCalculation(input: unknown): Checked<MaterialCalculation> {
  return checked(() => {
    if (!isRecord(input)) return reject('The request is not valid.');
    const measurements = readRecords(input.measurements, 'the measurements').map((entry): Measurement => {
      const label = readText(entry.label, 'a measurement name', NAME_MAX_LENGTH);
      return { key: readKey(entry.key), label, unit: readUnit(entry.unit), startsAt: readAmount(entry.startsAt, label) };
    });
    const totals = readTotals(input.totals, measurements.map(({ key }) => key));
    const fields = [...measurements, ...totals];
    const keys = fields.map(({ key }) => key);
    if (fields.some(({ key, label }) => key === SKU_COVERS_KEY || label.toLowerCase() === SKU_COVERS_LABEL.toLowerCase())) return reject(`"${SKU_COVERS_LABEL}" comes from the SKU. Use another name.`);
    rejectRepeated(keys, (key) => `The key ${key} is used twice.`);
    rejectRepeated(fields.map(({ label }) => label.toLowerCase()), (label) => `The name "${label}" is used twice.`);
    const formulas = readRecords(input.formulas, 'the formulas').map((entry) => readFormula(entry, keys));
    rejectRepeated(formulas.map(({ id }) => id), (id) => `The formula key ${id} is used twice.`);
    rejectRepeated(formulas.map(({ name }) => name.toLowerCase()), (name) => `The formula name "${name}" is used twice.`);
    rejectRepeated(formulas.flatMap(({ skuCodes }) => skuCodes), (code) => `${code} has two formulas. Keep one.`);
    if (typeof input.startsCalculated !== 'boolean') return reject('Choose whether new lines start calculated.');
    return {
      name: readText(input.name, 'a name', NAME_MAX_LENGTH), subCategories: readCodes(input.subCategories, 'sub-category'),
      startsCalculated: input.startsCalculated, measurements, totals, formulas,
    };
  });
}

export function readLineCalculationRequest(input: unknown): Checked<LineCalculationRequest> {
  return checked(() => {
    if (!isRecord(input)) return reject('The request is not valid.');
    const typedInput = input.typedMeasurements ?? (input.isCalculated === false ? {} : null);
    if (typeof input.calculationId !== 'string' || !UUID_PATTERN.test(input.calculationId) || typeof input.isCalculated !== 'boolean' || !isRecord(typedInput)) {
      return reject('Send the calculation, its tick and its measurements.');
    }
    const rows = readRecords(input.rows, 'the raw materials').map((row): LineMaterialRow => {
      const code = readText(row.code, 'the raw material code', NAME_MAX_LENGTH);
      return { code, ownAmount: readAmount(row.ownAmount, `${code}: Based on`), handQuantity: readAmount(row.handQuantity, `${code}: Order quantity`) };
    });
    rejectRepeated(rows.map(({ code }) => code), (code) => `${code} is listed twice.`);
    const typed = Object.entries(typedInput).map(([key, amount]) => [readKey(key), readAmount(amount, key)] as const);
    return {
      calculationId: input.calculationId, isCalculated: input.isCalculated, shouldRecalculate: input.shouldRecalculate === true,
      typedMeasurements: Object.fromEntries(typed), rows,
    };
  });
}

function orderQuantityOf(row: LineCalculation['rows'][number], isCalculated: boolean, calculationMessage: string | null): number {
  const quantity = row.handQuantity === null ? row.calculatedQuantity : Math.round(row.handQuantity * 1000) / 1000;
  if (quantity === null) return reject(`${row.code}: ${calculationMessage ?? 'Type the order quantity.'}`);
  if (quantity === 0) return reject(`${row.code}: Type a quantity above 0.`);
  if (quantity >= QUANTITY_LIMIT) return reject(`${row.code}: The quantity is too large. Check the measurements.`);
  if (isCalculated && row.formula?.rounding === 'up' && !Number.isInteger(quantity)) return reject(`${row.code}: Type a whole number.`);
  return quantity;
}

function rowQuantity(
  formula: MaterialFormula, keys: readonly string[], measured: ReturnType<typeof measureWork>, ownAmount: number | null, coverage: PieceCoverage | null,
): MaterialQuantity {
  if (formulaProblem(formula.formula, [...keys, SKU_COVERS_KEY])) return { ok: false, message: 'Its measurements changed in Settings. Recalculate this line first.' };
  return materialQuantity(formula, measured, ownAmount, coverage);
}

export function calculateLine(
  request: LineCalculationRequest, current: SavedMaterialCalculation | null, previous: LineCalculation | null,
  coverageByCode: ReadonlyMap<string, PieceCoverage>,
): Checked<{ calculation: LineCalculation; materials: Array<{ code: string; qty: number }> }> {
  return checked(() => {
    const kept = previous?.calculationId === request.calculationId && !request.shouldRecalculate ? previous : null;
    const definition = kept ?? current ?? reject('These formulas are no longer in Settings. Reload the page.');
    const { name, measurements, totals } = definition;
    const keys = [...measurements, ...totals].map(({ key }) => key);
    const typedMeasurements: Record<string, number | null> = Object.fromEntries(
      measurements.map(({ key, startsAt }) => [key, Object.hasOwn(request.typedMeasurements, key) ? request.typedMeasurements[key] : startsAt]),
    );
    const measured = measureWork(measurements, totals, typedMeasurements);
    const materials: Array<{ code: string; qty: number }> = [];
    const rows = request.rows.map((requestedRow) => {
      const keptRow = kept?.rows.find(({ code }) => code === requestedRow.code);
      const formula = keptRow ? keptRow.formula : current?.formulas.find(({ skuCodes }) => skuCodes.includes(requestedRow.code)) ?? null;
      const usedCoverage = keptRow && keptRow.calculatedQuantity !== null ? keptRow.coverage : null;
      const coverage = usedCoverage ?? coverageByCode.get(requestedRow.code) ?? null;
      const result = formula && request.isCalculated ? rowQuantity(formula, keys, measured, requestedRow.ownAmount, coverage) : null;
      const row = { ...requestedRow, formula, coverage, calculatedQuantity: result?.ok ? result.quantity : null };
      materials.push({ code: row.code, qty: orderQuantityOf(row, request.isCalculated, result && !result.ok ? result.message : null) });
      return row;
    });
    return { calculation: { calculationId: request.calculationId, name, isCalculated: request.isCalculated, measurements, totals, typedMeasurements, rows }, materials };
  });
}
