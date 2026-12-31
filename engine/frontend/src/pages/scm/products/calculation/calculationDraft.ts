import {
  MAX_WASTE_PERCENT, SKU_COVERS_LABEL, formulaProblem, isDraftCalculation, readTokens, renameInFormula, usesSkuCovers,
  type CalculationSettings, type MaterialCalculation, type MaterialFormula, type Measurement, type SavedMaterialCalculation,
} from '../../../../vendor/shared/material-formula';
import type { CalculationChoices, MaterialChoice, WorkChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { parseTypedAmount } from './typedAmount';

export const NAME_MAX_LENGTH = 60;
export const UNIT_MAX_LENGTH = 12;
export const UNSAVED_PAINTING_KEY = 'unsaved-painting';
export const DISCARD_CHANGES_QUESTION = { title: 'Discard your changes?', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true };
export const DELETE_FORMULA_QUESTION = { title: 'Delete this formula?', body: 'Its SKUs will have no formula. Saved orders keep their quantities.', confirmLabel: 'Delete', cancelLabel: 'Keep it', danger: true };
export const REPLACE_INPUTS_QUESTION = { title: 'Replace the inputs and formula?', body: 'The work and SKUs stay the same.', confirmLabel: 'Replace', cancelLabel: 'Keep mine' };

export const USUAL_WASTE_TEXT = '5';
const MAX_TYPED_NUMBER = 1_000_000;
const DECIMAL_SCALE = 10_000;
const KEY_ID_LENGTH = 8;
const SAVE_ONLY_PREFIX = 'blank';

export interface NumberDraft { key: string; label: string; nameInFormula: string; unit: string; startsText: string }
export interface FormulaDraft extends Omit<MaterialFormula, 'wastePercent' | 'isDraft'> { wasteText: string | null }
export interface SelectionDraft { workSkuId: string | null; measurements: NumberDraft[]; formula: FormulaDraft }
export interface SelectionEntry { selectionKey: string; savedName: string; isDraft: boolean; draft: SelectionDraft }
export interface OpenedSelection extends SelectionEntry { saved: { id: string; version: number } | null; startedAs: SelectionDraft }
export interface FormulaTemplate { templateKey: string; name: string; measurements: NumberDraft[]; text: string; wasteText: string | null }
export type Problems = Readonly<Record<string, string>>;
type TypedReading = ReturnType<typeof parseTypedAmount>;

export const newKey = (prefix: 'n' | 'f' | 's'): string => `${prefix}_${crypto.randomUUID().slice(0, KEY_ID_LENGTH)}`;
export const newNumber = (): NumberDraft => ({ key: newKey('n'), label: '', nameInFormula: '', unit: '', startsText: '' });
export const newFormula = (text: string): FormulaDraft => ({ id: newKey('f'), text, subCategories: [], materialIds: [], wasteText: null });

export function toDraft({ workSkuId, measurements, formulas }: Omit<SavedMaterialCalculation, 'id' | 'version' | 'name'>): SelectionDraft {
  const formula = formulas.at(0);
  return {
    workSkuId,
    measurements: measurements.map(({ key, label, unit, startsAt }) => ({ key, label, nameInFormula: label, unit, startsText: startsAt === null ? '' : String(startsAt) })),
    formula: formula ? {
      id: formula.id, text: formula.text, subCategories: [...formula.subCategories], materialIds: [...formula.materialIds],
      wasteText: formula.wastePercent > 0 ? String(formula.wastePercent) : null,
    } : newFormula(''),
  };
}

export function openNewSelection(): OpenedSelection {
  const draft: SelectionDraft = { workSkuId: null, measurements: [], formula: newFormula('') };
  return { selectionKey: newKey('s'), savedName: '', isDraft: false, saved: null, draft, startedAs: draft };
}

export function openSelection({ id, version, name, ...calculation }: SavedMaterialCalculation): OpenedSelection {
  const draft = toDraft(calculation);
  return { selectionKey: id ?? UNSAVED_PAINTING_KEY, savedName: name, isDraft: isDraftCalculation(calculation), saved: id === null ? null : { id, version }, draft, startedAs: draft };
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

export const isStarted = ({ measurements, formula }: SelectionDraft): boolean =>
  measurements.length + formula.subCategories.length + formula.materialIds.length > 0 || formula.text.trim() !== '';

export const othersOfWork = (entries: readonly SelectionEntry[], opened: SelectionEntry): SelectionEntry[] =>
  entries.filter(({ selectionKey, draft, isDraft }) => !isDraft && selectionKey !== opened.selectionKey && draft.workSkuId !== null && draft.workSkuId === opened.draft.workSkuId);

export function withWork(draft: SelectionDraft, workSkuId: string, entries: readonly SelectionEntry[]): SelectionDraft {
  const sibling = isStarted(draft) ? undefined : entries.find((entry) => entry.draft.workSkuId === workSkuId)?.draft;
  if (!sibling) return { ...draft, workSkuId };
  return { workSkuId, measurements: sibling.measurements, formula: { ...draft.formula, text: sibling.formula.text, wasteText: sibling.formula.wasteText } };
}

const COVERAGE_LABEL = 'Coverage';
const PAINT_TEMPLATE: FormulaTemplate = {
  templateKey: 'paint',
  name: 'Paint',
  // The same keys as the built-in Painting formula, so numbers typed on earlier orders still match.
  measurements: [
    { key: 'wall', label: 'Wall', nameInFormula: 'Wall', unit: 'sqft', startsText: '' },
    { key: 'openings', label: 'Doors and windows', nameInFormula: 'Doors and windows', unit: 'sqft', startsText: '' },
    { key: 'coats', label: 'Coats', nameInFormula: 'Coats', unit: '', startsText: '2' },
    { key: 'coverage', label: COVERAGE_LABEL, nameInFormula: COVERAGE_LABEL, unit: 'sqft/L', startsText: '90' },
  ],
  text: `({Wall} - {Doors and windows}) * {Coats} / {${COVERAGE_LABEL}}`,
  wasteText: null,
};

export function listTemplates(entries: readonly SelectionEntry[], opened: SelectionEntry, choices: Pick<CalculationChoices, 'works' | 'subCategories'>): FormulaTemplate[] {
  const saved = entries.filter(({ selectionKey, isDraft, draft }) => selectionKey !== opened.selectionKey && !isDraft && draft.formula.text.trim() !== '');
  return [PAINT_TEMPLATE, ...saved.map((entry): FormulaTemplate => ({
    templateKey: entry.selectionKey,
    name: `${nameOfSelection(entry, choices.works)}, ${describePicked(entry.draft.formula, choices)}`,
    measurements: entry.draft.measurements, text: entry.draft.formula.text, wasteText: entry.draft.formula.wasteText,
  }))];
}

export const withTemplate = (draft: SelectionDraft, { measurements, text, wasteText }: FormulaTemplate): SelectionDraft => (
  { ...draft, measurements, formula: { ...draft.formula, text, wasteText } }
);

export function withSubCategory(formula: FormulaDraft, code: string, isTicked: boolean, materials: readonly MaterialChoice[]): FormulaDraft {
  if (!isTicked) return { ...formula, subCategories: formula.subCategories.filter((other) => other !== code) };
  const insideIds = new Set(materials.filter(({ subCategory }) => subCategory === code).map(({ id }) => id));
  return { ...formula, subCategories: [...formula.subCategories, code], materialIds: formula.materialIds.filter((id) => !insideIds.has(id)) };
}

export function coveredMaterials({ subCategories, materialIds }: FormulaDraft, others: readonly SelectionEntry[], materials: readonly MaterialChoice[]): MaterialChoice[] {
  const pickedIds = new Set(materialIds);
  const pickedCodes = new Set(subCategories);
  const pickedElsewhere = new Set(others.flatMap(({ draft }) => draft.formula.materialIds));
  return materials.filter(({ id, subCategory }) => pickedIds.has(id) || (pickedCodes.has(subCategory) && !pickedElsewhere.has(id)));
}

const MAX_NAMED_GROUPS = 2;
export const countSkus = (skuCount: number): string => `${skuCount.toLocaleString('en-US')} ${skuCount === 1 ? 'SKU' : 'SKUs'}`;
export const labelOfSubCategory = (code: string, { subCategories }: Pick<CalculationChoices, 'subCategories'>): string =>
  subCategories.find((choice) => choice.code === code)?.label ?? code;

export function describePicked({ subCategories, materialIds }: Pick<FormulaDraft, 'subCategories' | 'materialIds'>, choices: Pick<CalculationChoices, 'subCategories'>): string {
  const groups = [...subCategories.map((code) => labelOfSubCategory(code, choices)), ...(materialIds.length > 0 ? [countSkus(materialIds.length)] : [])];
  if (groups.length === 0) return 'No SKU yet';
  const moreCount = groups.length - MAX_NAMED_GROUPS;
  return moreCount > 0 ? `${groups.slice(0, MAX_NAMED_GROUPS).join(', ')} and ${moreCount} more` : groups.join(', ');
}

export function findMoving({ subCategories, materialIds }: FormulaDraft, others: readonly SelectionEntry[]): Pick<FormulaDraft, 'subCategories' | 'materialIds'> {
  const ownedCodes = new Set(others.flatMap(({ draft }) => draft.formula.subCategories));
  const ownedIds = new Set(others.flatMap(({ draft }) => draft.formula.materialIds));
  return { subCategories: subCategories.filter((code) => ownedCodes.has(code)), materialIds: materialIds.filter((id) => ownedIds.has(id)) };
}

export const canSaveDraft = ({ isDraft, saved, selectionKey }: OpenedSelection): boolean => isDraft || (saved === null && selectionKey !== UNSAVED_PAINTING_KEY);

export const hasChanges = ({ draft, startedAs }: OpenedSelection): boolean => JSON.stringify(draft) !== JSON.stringify(startedAs);

const tidyName = (name: string): string => name.trim().replace(/\s+/g, ' ');
const comparableName = (name: string): string => tidyName(name).toLowerCase();

export const namedNumbers = (measurements: readonly NumberDraft[]): Array<Pick<Measurement, 'key' | 'label'>> =>
  measurements.map(({ key, nameInFormula }) => ({ key, label: nameInFormula }));

const findCoverageInput = (measurements: readonly NumberDraft[]): NumberDraft | undefined =>
  measurements.find(({ nameInFormula }) => comparableName(nameInFormula) === comparableName(COVERAGE_LABEL));

export const hasCoverageInput = (measurements: readonly NumberDraft[]): boolean => findCoverageInput(measurements) !== undefined;

export function findCoverageHint(text: string, measurements: readonly NumberDraft[]): string {
  const coverage = findCoverageInput(measurements);
  if (!coverage) return usesSkuCovers(text) ? '' : `Add ${COVERAGE_LABEL} in 3. Inputs, then / {${COVERAGE_LABEL}} at the end.`;
  const isUsed = readTokens(text, namedNumbers(measurements)).some((token) => token.kind === 'name' && token.key === coverage.key);
  if (isUsed) return '';
  return usesSkuCovers(text) ? `Change {${SKU_COVERS_LABEL}} to {${coverage.nameInFormula}}.` : `Add / {${coverage.nameInFormula}} at the end.`;
}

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
    formula: { ...draft.formula, text: renameInFormula(draft.formula.text, namesBefore, newNames) },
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

const toFormula = ({ id, text, subCategories, materialIds, wasteText }: FormulaDraft): MaterialFormula => (
  { id, text: text.trim(), subCategories, materialIds, wastePercent: readWaste(wasteText ?? '').amount ?? 0 }
);

export function toCalculation({ workSkuId, measurements, formula }: SelectionDraft): MaterialCalculation {
  return { workSkuId: workSkuId ?? '', measurements: toMeasurements(measurements), formulas: [toFormula(formula)] };
}

export function toDraftCalculation(draft: SelectionDraft): MaterialCalculation {
  const calculation = toCalculation(draft);
  return { ...calculation, formulas: calculation.formulas.map((formula) => ({ ...formula, isDraft: true })) };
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

function findFormulaProblems({ text, subCategories, materialIds, wasteText }: FormulaDraft, measurements: readonly NumberDraft[]): Record<string, string> {
  const problems: Record<string, string> = {};
  if (subCategories.length + materialIds.length === 0) problems.blankMaterials = 'Pick at least one SKU.';
  const textProblem = formulaProblem(text, namedNumbers(measurements));
  if (textProblem) problems[text.trim() ? 'text' : 'blankText'] = textProblem;
  const { message: wasteProblem } = readWaste(wasteText ?? '');
  if (wasteProblem) problems.waste = wasteProblem;
  if (wasteText !== null && !wasteText.trim()) problems.blankWaste = 'Type the waste, or untick Add waste.';
  return problems;
}

export function findProblems(draft: SelectionDraft): Problems {
  return {
    ...(draft.workSkuId === null ? { blankWork: 'Pick the work.' } : {}),
    ...(draft.measurements.length === 0 ? { blankNumbers: 'Add at least one input.' } : {}),
    ...findNumberProblems(draft.measurements),
    ...findFormulaProblems(draft.formula, draft.measurements),
  };
}

export function pickShownProblems(problems: Problems, hasTriedSave: boolean): Problems {
  if (hasTriedSave) return problems;
  return Object.fromEntries(Object.entries(problems).filter(([problemId]) => !problemId.startsWith(SAVE_ONLY_PREFIX)));
}

export function settingsToTry({ measurements, formula }: SelectionDraft, materialId: string | undefined): CalculationSettings | null {
  if (materialId === undefined || Object.keys(findNumberProblems(measurements)).length > 0) return null;
  if (formulaProblem(formula.text, namedNumbers(measurements))) return null;
  return { measurements: toMeasurements(measurements), formulas: [{ ...toFormula(formula), subCategories: [], materialIds: [materialId] }] };
}
