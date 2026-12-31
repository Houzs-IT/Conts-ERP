import {
  MAX_WASTE_PERCENT, SKU_COVERS_LABEL, formulaProblem, renameInFormula, repeatedMaterial,
  type CalculationSettings, type MaterialCalculation, type MaterialFormula, type Measurement, type SavedMaterialCalculation,
} from '../../../../vendor/shared/material-formula';
import type { WorkChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { parseTypedAmount } from './typedAmount';

export const NAME_MAX_LENGTH = 60;
export const UNIT_MAX_LENGTH = 12;
export const UNSAVED_PAINTING_KEY = 'unsaved-painting';
export const DISCARD_CHANGES_QUESTION = { title: 'Discard your changes?', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true };

export const USUAL_WASTE_TEXT = '5';
const MAX_TYPED_NUMBER = 1_000_000;
const DECIMAL_SCALE = 10_000;
const KEY_ID_LENGTH = 8;
const SAVE_ONLY_PREFIX = 'blank';

export interface NumberDraft { key: string; label: string; nameInFormula: string; unit: string; startsText: string }
export interface FormulaDraft extends Omit<MaterialFormula, 'wastePercent'> { wasteText: string | null }
export interface SelectionDraft { workSkuId: string | null; measurements: NumberDraft[]; formulas: FormulaDraft[] }
export interface SelectionEntry { selectionKey: string; savedName: string; draft: SelectionDraft }
export interface OpenedSelection extends SelectionEntry { saved: { id: string; version: number } | null; startedAs: SelectionDraft }
export type Problems = Readonly<Record<string, string>>;
type TypedReading = ReturnType<typeof parseTypedAmount>;

export const newKey = (prefix: 'n' | 'f' | 's'): string => `${prefix}_${crypto.randomUUID().slice(0, KEY_ID_LENGTH)}`;
export const newNumber = (): NumberDraft => ({ key: newKey('n'), label: '', nameInFormula: '', unit: '', startsText: '' });
export const newFormula = (text: string): FormulaDraft => ({ id: newKey('f'), text, materialIds: [], wasteText: null });

export function toDraft({ workSkuId, measurements, formulas }: Omit<SavedMaterialCalculation, 'id' | 'version' | 'name'>): SelectionDraft {
  return {
    workSkuId,
    measurements: measurements.map(({ key, label, unit, startsAt }) => ({ key, label, nameInFormula: label, unit, startsText: startsAt === null ? '' : String(startsAt) })),
    formulas: formulas.map(({ id, text, materialIds, wastePercent }) => ({ id, text, materialIds: [...materialIds], wasteText: wastePercent > 0 ? String(wastePercent) : null })),
  };
}

export function openNewSelection(): OpenedSelection {
  const draft: SelectionDraft = { workSkuId: null, measurements: [], formulas: [newFormula('')] };
  return { selectionKey: newKey('s'), savedName: '', saved: null, draft, startedAs: draft };
}

export function openSelection({ id, version, name, ...calculation }: SavedMaterialCalculation): OpenedSelection {
  const draft = toDraft(calculation);
  return { selectionKey: id ?? UNSAVED_PAINTING_KEY, savedName: name, saved: id === null ? null : { id, version }, draft, startedAs: draft };
}

export function listSelections(calculations: readonly SavedMaterialCalculation[], opened: SelectionEntry): SelectionEntry[] {
  const entries = calculations.map((calculation): SelectionEntry => openSelection(calculation));
  return entries.some(({ selectionKey }) => selectionKey === opened.selectionKey)
    ? entries.map((entry) => (entry.selectionKey === opened.selectionKey ? opened : entry))
    : [...entries, opened];
}

export function openListed(calculations: readonly SavedMaterialCalculation[], wantedKey?: string): OpenedSelection {
  const wanted = calculations.find(({ id }) => (id ?? UNSAVED_PAINTING_KEY) === wantedKey) ?? calculations.at(0);
  return wanted ? openSelection(wanted) : openNewSelection();
}

export const nameOfSelection = ({ draft, savedName }: SelectionEntry, works: readonly WorkChoice[]): string =>
  works.find(({ id }) => id === draft.workSkuId)?.name || savedName || 'New work';

export const hasChanges = ({ draft, startedAs }: OpenedSelection): boolean => JSON.stringify(draft) !== JSON.stringify(startedAs);

const tidyName = (name: string): string => name.trim().replace(/\s+/g, ' ');
const comparableName = (name: string): string => tidyName(name).toLowerCase();

export const namedNumbers = (measurements: readonly NumberDraft[]): Array<Pick<Measurement, 'key' | 'label'>> =>
  measurements.map(({ key, nameInFormula }) => ({ key, label: nameInFormula }));

function findUsableNames(measurements: readonly NumberDraft[]): Record<string, string> {
  const typedNames = measurements.map(({ label }) => comparableName(label));
  const isUsable = (name: string): boolean => name !== '' && name !== comparableName(SKU_COVERS_LABEL) && typedNames.filter((other) => other === name).length === 1;
  const keptNames = measurements.filter(({ label }) => !isUsable(comparableName(label))).map(({ nameInFormula }) => comparableName(nameInFormula));
  return Object.fromEntries(measurements.flatMap(({ key, label }): Array<[string, string]> => (
    isUsable(comparableName(label)) && !keptNames.includes(comparableName(label)) ? [[key, tidyName(label)]] : []
  )));
}

export function withMeasurements(draft: SelectionDraft, typedMeasurements: NumberDraft[]): SelectionDraft {
  const measurements = typedMeasurements.map((measurement) => ({ ...measurement, label: measurement.label.replace(/[{}]/g, '') }));
  const newNames = findUsableNames(measurements);
  const namesBefore = namedNumbers(measurements);
  return {
    ...draft,
    measurements: measurements.map((measurement) => ({ ...measurement, nameInFormula: newNames[measurement.key] ?? measurement.nameInFormula })),
    formulas: draft.formulas.map((formula) => ({ ...formula, text: renameInFormula(formula.text, namesBefore, newNames) })),
  };
}

function readLimited(typedText: string, name: string, limit: number, tooBig: string): TypedReading {
  const parsed = parseTypedAmount(typedText);
  if (parsed.amount === null) return parsed;
  if (parsed.amount > limit) return { amount: null, message: tooBig };
  const isTooPrecise = Math.round(parsed.amount * DECIMAL_SCALE) / DECIMAL_SCALE !== parsed.amount;
  return isTooPrecise ? { amount: null, message: `${name} can have at most 4 decimal places.` } : parsed;
}

export const readDefault = (typedText: string): TypedReading => readLimited(typedText, 'Default', MAX_TYPED_NUMBER, 'Default can be up to 1,000,000.');
export const readTypedNumber = (typedText: string): TypedReading => readLimited(typedText, 'The number', MAX_TYPED_NUMBER, 'Type a number up to 1,000,000.');
export const readWaste = (typedText: string): TypedReading => readLimited(typedText, 'Waste', MAX_WASTE_PERCENT, 'Type the waste from 0 to 100.');

export function describeConflict(saved: OpenedSelection['saved'], calculations: readonly SavedMaterialCalculation[]): string {
  if (!saved) return '';
  const latest = calculations.find(({ id }) => id === saved.id);
  if (!latest) return 'Someone else deleted this. Press Cancel.';
  return latest.version > saved.version ? 'Someone else changed this. Press Cancel.' : '';
}

const toMeasurements = (measurements: readonly NumberDraft[]): Measurement[] => measurements.map(({ key, label, unit, startsText }) => ({
  key, label: tidyName(label), unit: unit.trim(), startsAt: readDefault(startsText).amount,
}));

const toFormula = ({ id, text, materialIds, wasteText }: FormulaDraft): MaterialFormula => (
  { id, text: text.trim(), materialIds, wastePercent: readWaste(wasteText ?? '').amount ?? 0 }
);

export function toCalculation({ workSkuId, measurements, formulas }: SelectionDraft): MaterialCalculation {
  return { workSkuId: workSkuId ?? '', measurements: toMeasurements(measurements), formulas: formulas.map(toFormula) };
}

function findNumberProblems(measurements: readonly NumberDraft[]): Record<string, string> {
  const problems: Record<string, string> = {};
  const earlierNames: string[] = [];
  for (const { key, label, startsText } of measurements) {
    const name = comparableName(label);
    if (!name) problems[`blankLabel:${key}`] = 'Type a name.';
    else if (name === comparableName(SKU_COVERS_LABEL)) problems[`label:${key}`] = 'This name comes from the SKU. Use another one.';
    else if (earlierNames.includes(name)) problems[`label:${key}`] = `${tidyName(label)} is already used. Use another name.`;
    earlierNames.push(name);
    const { message } = readDefault(startsText);
    if (message) problems[`starts:${key}`] = message;
  }
  return problems;
}

function findFormulaProblems({ id, text, materialIds, wasteText }: FormulaDraft, measurements: readonly NumberDraft[]): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!materialIds.length) problems[`blankMaterials:${id}`] = 'Pick at least one SKU.';
  const textProblem = formulaProblem(text, namedNumbers(measurements));
  if (textProblem) problems[text.trim() ? `text:${id}` : `blankText:${id}`] = textProblem;
  const { message: wasteProblem } = readWaste(wasteText ?? '');
  if (wasteProblem) problems[`waste:${id}`] = wasteProblem;
  if (wasteText !== null && !wasteText.trim()) problems[`blankWaste:${id}`] = 'Type the waste, or untick Add waste.';
  return problems;
}

export function findProblems(draft: SelectionDraft, takenWorkIds: readonly string[]): Problems {
  const problems: Record<string, string> = {};
  if (draft.workSkuId === null) problems.blankWork = 'Pick the work.';
  else if (takenWorkIds.includes(draft.workSkuId)) problems.work = 'This work already has a calculation. Pick another one.';
  if (!draft.measurements.length) problems.blankNumbers = 'Add at least one input.';
  Object.assign(problems, findNumberProblems(draft.measurements), ...draft.formulas.map((formula) => findFormulaProblems(formula, draft.measurements)));
  const repeatedId = repeatedMaterial(draft.formulas);
  const repeater = draft.formulas.filter(({ materialIds }) => materialIds.some((materialId) => materialId === repeatedId)).at(-1);
  if (repeater) problems[`materials:${repeater.id}`] = 'A SKU is in two formulas. Remove it from one.';
  return problems;
}

export function pickShownProblems(problems: Problems, hasTriedSave: boolean): Problems {
  if (hasTriedSave) return problems;
  return Object.fromEntries(Object.entries(problems).filter(([problemId]) => !problemId.startsWith(SAVE_ONLY_PREFIX)));
}

export function settingsToTry({ measurements }: SelectionDraft, formula: FormulaDraft, materialId: string | undefined): CalculationSettings | null {
  if (materialId === undefined || Object.keys(findNumberProblems(measurements)).length > 0) return null;
  if (formulaProblem(formula.text, namedNumbers(measurements))) return null;
  return { measurements: toMeasurements(measurements), formulas: [{ ...toFormula(formula), materialIds: [materialId] }] };
}
