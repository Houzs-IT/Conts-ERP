import { SKU_COVERS_LABEL, type MaterialFormula, type Measurement, type MeasurementTotal } from '../../../../vendor/shared/material-formula';
import type { MaterialCalculation, SavedMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import { findFormulaError, listFormulaNames, listMeasurementNames, newKey, parseTypedAmount, type MeasuredWork } from './formulaText';

export interface FormulaDraft { type: 'formula'; savedWorkId: string | null; workId: string; entry: MaterialFormula }
export interface MeasurementDraft extends Measurement { startsText: string }
export interface WorkDraft {
  type: 'work';
  savedWork: SavedMaterialCalculation | null;
  name: string;
  subCategories: string[];
  measurements: MeasurementDraft[];
  totals: MeasurementTotal[];
}
export type Draft = FormulaDraft | WorkDraft;
export type Problems = Readonly<Record<string, string>>;

export const blankMeasurement = (): MeasurementDraft => ({ key: newKey('number'), label: '', unit: '', startsAt: null, startsText: '' });
export const blankTotal = (): MeasurementTotal => ({ key: newKey('total'), label: '', unit: '', formula: '' });

export function startFormulaDraft(work: SavedMaterialCalculation, entry: MaterialFormula | null): FormulaDraft {
  const firstKey = listMeasurementNames(work).at(0)?.key ?? '';
  return {
    type: 'formula', savedWorkId: entry ? work.id : null, workId: work.id,
    entry: entry ?? { id: newKey('formula'), name: '', skuCodes: [], basedOn: firstKey, formula: `{${firstKey}}`, rounding: 'up' },
  };
}

export function startWorkDraft(work: SavedMaterialCalculation | null): WorkDraft {
  return {
    type: 'work', savedWork: work, name: work?.name ?? '', subCategories: work?.subCategories ?? [], totals: work?.totals ?? [],
    measurements: work?.measurements.map((measurement) => ({ ...measurement, startsText: measurement.startsAt === null ? '' : String(measurement.startsAt) })) ?? [blankMeasurement()],
  };
}

export function measuredWorkOf({ measurements, totals }: WorkDraft): MeasuredWork {
  return {
    measurements: measurements.map(({ key, label, unit, startsText }) => ({ key, label: label.trim(), unit: unit.trim(), startsAt: parseTypedAmount(startsText).amount })),
    totals: totals.map(({ key, label, unit, formula }) => ({ key, label: label.trim(), unit: unit.trim(), formula: formula.trim() })),
  };
}

export function workToSave(draft: WorkDraft): MaterialCalculation & { id?: string; version?: number } {
  const { measurements, totals } = measuredWorkOf(draft);
  return {
    startsCalculated: true, formulas: [], ...draft.savedWork,
    name: draft.name.trim(), subCategories: draft.subCategories, measurements: [...measurements], totals: [...totals],
  };
}

const comparableName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();
const isSameName = (first: string, second: string): boolean => comparableName(first) === comparableName(second);

export const findFormulaOfSku = (work: MaterialCalculation, skuCode: string, ownFormulaId: string): MaterialFormula | undefined => (
  work.formulas.find(({ id, skuCodes }) => id !== ownFormulaId && skuCodes.includes(skuCode))
);

export function findFormulaDraftProblems({ entry }: FormulaDraft, work: SavedMaterialCalculation): Problems {
  const problems: Record<string, string> = {};
  const names = listFormulaNames(work);
  if (!entry.name.trim()) problems.name = 'Type a name for this formula.';
  else if (work.formulas.some(({ id, name }) => id !== entry.id && isSameName(name, entry.name))) problems.name = 'This work already has a formula with this name.';
  const takenCode = entry.skuCodes.find((code) => findFormulaOfSku(work, code, entry.id));
  if (!entry.skuCodes.length) problems.skus = 'Pick at least one raw material.';
  else if (takenCode) problems.skus = `${takenCode} already has the ${findFormulaOfSku(work, takenCode, entry.id)?.name} formula. Remove it here first.`;
  const formulaError = findFormulaError(entry.formula, names);
  const basedOnName = names.find(({ key }) => key === entry.basedOn)?.name;
  if (formulaError) problems.formula = formulaError;
  else if (!entry.formula.includes(`{${entry.basedOn}}`)) problems.formula = `Use {${basedOnName}} in the formula, or change Based on.`;
  return problems;
}

function findMeasurementNameProblem(label: string, earlierLabels: readonly string[]): string {
  if (!label.trim()) return 'Type a name.';
  if (/[{}]/.test(label)) return 'Remove the curly brackets from the name.';
  if (isSameName(label, SKU_COVERS_LABEL)) return 'This name comes from the SKU. Use another one.';
  return earlierLabels.some((earlierLabel) => isSameName(earlierLabel, label)) ? 'This name is already used in this work.' : '';
}

export function findWorkDraftProblems(draft: WorkDraft, works: readonly SavedMaterialCalculation[]): Problems {
  const problems: Record<string, string> = {};
  if (!draft.name.trim()) problems.name = 'Type a name for this work.';
  else if (works.some(({ id, name }) => id !== draft.savedWork?.id && isSameName(name, draft.name))) problems.name = 'There is already a work with this name.';
  if (!draft.measurements.length) problems.measurements = 'Add at least one number.';
  if (!draft.subCategories.length) problems.subCategories = 'Pick at least one sub-category.';
  const fields = [...draft.measurements, ...draft.totals];
  fields.forEach(({ key, label }, position) => {
    const nameProblem = findMeasurementNameProblem(label, fields.slice(0, position).map((field) => field.label));
    if (nameProblem) problems[`label:${key}`] = nameProblem;
  });
  for (const { key, startsText } of draft.measurements) {
    const { message } = parseTypedAmount(startsText);
    if (message) problems[`value:${key}`] = message;
  }
  const names = listMeasurementNames(draft);
  draft.totals.forEach(({ key, formula }, position) => {
    const formulaError = findFormulaError(formula, names.slice(0, draft.measurements.length + position), names);
    if (formulaError) problems[`formula:${key}`] = formulaError;
  });
  return problems;
}

export function pickShownProblems(problems: Problems, draft: Draft, hasTriedSave: boolean): Problems {
  if (hasTriedSave) return problems;
  const typedFormulaIds = draft.type === 'formula'
    ? (draft.entry.formula.trim() ? ['formula'] : [])
    : draft.totals.filter(({ formula }) => formula.trim()).map(({ key }) => `formula:${key}`);
  return Object.fromEntries(Object.entries(problems).filter(([problemId]) => problemId.startsWith('value:') || typedFormulaIds.includes(problemId)));
}
