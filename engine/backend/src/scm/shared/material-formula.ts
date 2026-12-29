export const SKU_COVERS_KEY = 'sku_covers';
export const SKU_COVERS_LABEL = 'SKU covers';
export const COVERAGE_UNITS = ['sqft', 'ft', 'm'] as const;
export const FORMULA_SIGNS = ['+', '-', '*', '/'] as const;
export const MAX_FORMULA_PARTS = 20;
export const MAX_WASTE_PERCENT = 100;
export const PAINTING_SUB_CATEGORY = 'PAINTING';

export type CoverageUnit = (typeof COVERAGE_UNITS)[number];
export type FormulaSign = (typeof FORMULA_SIGNS)[number];
export interface PieceCoverage { amount: number; unit: CoverageUnit }
export interface Measurement { key: string; label: string; unit: string; startsAt: number | null }
export interface FormulaPart { sign: FormulaSign; key: string }
export interface MaterialFormula { id: string; subCategories: string[]; parts: FormulaPart[]; wastePercent: number }
export interface MaterialCalculation { name: string; subCategories: string[]; measurements: Measurement[]; formulas: MaterialFormula[] }
export interface SavedMaterialCalculation extends MaterialCalculation { id: string; version: number }
export interface CalculationSettings { measurements: Measurement[]; formulas: MaterialFormula[] }
export interface FormulaSettings { measurements: Measurement[]; formula: MaterialFormula }
export type TypedNumbers = Readonly<Record<string, number | null>>;
export type FormulaResult = { ok: true; beforeWaste: number; amount: number } | { ok: false; message: string };

export const DEFAULT_PAINTING: MaterialCalculation = {
  name: 'Painting',
  subCategories: [PAINTING_SUB_CATEGORY],
  measurements: [
    { key: 'wall', label: 'Wall', unit: 'sqft', startsAt: null },
    { key: 'openings', label: 'Doors and windows', unit: 'sqft', startsAt: null },
    { key: 'coats', label: 'Coats', unit: '', startsAt: 2 },
  ],
  formulas: [{
    id: 'paint',
    subCategories: ['PAINT_SEALANT'],
    parts: [{ sign: '+', key: 'wall' }, { sign: '-', key: 'openings' }, { sign: '*', key: 'coats' }, { sign: '/', key: SKU_COVERS_KEY }],
    wastePercent: 0,
  }],
};

export function findPaintingCalculation<Calculation extends MaterialCalculation>(calculations: readonly Calculation[]): Calculation | undefined {
  return calculations.find(({ subCategories }) => subCategories.includes(PAINTING_SUB_CATEGORY));
}

export function formulaForSubCategory(formulas: readonly MaterialFormula[], subCategory: string): MaterialFormula | undefined {
  return formulas.find(({ subCategories }) => subCategories.includes(subCategory));
}

export function settingsForFormula({ measurements, formulas }: CalculationSettings, formulaId: string | undefined): FormulaSettings {
  return { measurements, formula: formulas.find(({ id }) => id === formulaId) ?? formulas[0] };
}

export function usedMeasurements({ measurements, formula }: FormulaSettings): Measurement[] {
  return measurements.filter(({ key }, position) => position === 0 || formula.parts.some((part) => part.key === key));
}

export function repeatedRawSubCategory(formulas: readonly Pick<MaterialFormula, 'subCategories'>[]): string | undefined {
  const codes = formulas.flatMap(({ subCategories }) => subCategories);
  return codes.find((code, position) => codes.indexOf(code) !== position);
}

export function formulaProblem(parts: readonly FormulaPart[], measurementKeys: readonly string[]): string | null {
  if (parts.length === 0) return 'Add a number to the formula.';
  if (parts.length > MAX_FORMULA_PARTS) return `A formula can have up to ${MAX_FORMULA_PARTS} numbers.`;
  if (parts.some(({ key }) => key !== SKU_COVERS_KEY && !measurementKeys.includes(key))) return 'The formula uses a number that was removed. Pick another one.';
  return parts.some(({ key }) => key !== SKU_COVERS_KEY) ? null : 'Use at least one number that staff type.';
}

function applySign(total: number, sign: FormulaSign, amount: number): number {
  switch (sign) {
    case '+': return total + amount;
    case '-': return total - amount;
    case '*': return total * amount;
    case '/': return total / amount;
  }
}

export function solveFormula(
  { measurements, formula }: FormulaSettings, typed: TypedNumbers, skuCovers: number | null, wastePercent = formula.wastePercent,
): FormulaResult {
  let total = 0;
  for (const { sign, key } of formula.parts) {
    const measurement = measurements.find((candidate) => candidate.key === key);
    if (key !== SKU_COVERS_KEY && !measurement) return { ok: false, message: 'The formula uses a number that was removed. Check the Calculation tab.' };
    if (key === SKU_COVERS_KEY && !(skuCovers !== null && skuCovers > 0)) return { ok: false, message: 'This SKU has no cover number yet. Add it in SKU master.' };
    const amount = key === SKU_COVERS_KEY ? skuCovers ?? 0 : typed[key] ?? measurement?.startsAt ?? 0;
    if (sign === '/' && amount === 0) return { ok: false, message: `${measurement?.label ?? SKU_COVERS_LABEL} cannot be 0.` };
    total = applySign(total, sign, amount);
  }
  if (!Number.isFinite(total)) return { ok: false, message: 'That amount is too large. Check the numbers.' };
  if (total <= 0) return { ok: false, message: 'The amount works out to 0 or less. Check the numbers.' };
  return { ok: true, beforeWaste: total, amount: total * (1 + wastePercent / 100) };
}

const SHOWN_SIGNS: Readonly<Record<FormulaSign, string>> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const isSum = (sign: FormulaSign): boolean => sign === '+' || sign === '-';

export function describeFormula(parts: readonly FormulaPart[], nameOf: (key: string) => string): string {
  let text = '';
  let isOpenSum = false;
  parts.forEach(({ sign, key }, position) => {
    if (position === 0) {
      text = nameOf(key);
      return;
    }
    const left = isOpenSum && !isSum(sign) ? `(${text})` : text;
    text = `${left} ${SHOWN_SIGNS[sign]} ${nameOf(key)}`;
    isOpenSum = isSum(sign);
  });
  return text;
}
