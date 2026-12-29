import {
  DEFAULT_PAINTING, MAX_WASTE_PERCENT, PAINTING_SUB_CATEGORY, SKU_COVERS_KEY, SKU_COVERS_LABEL, findPaintingCalculation, formulaProblem,
  repeatedRawSubCategory, type CalculationSettings, type FormulaPart, type MaterialCalculation, type MaterialFormula,
  type SavedMaterialCalculation,
} from '../../../../vendor/shared/material-formula';
import { parseTypedAmount } from './typedAmount';

export const NAME_MAX_LENGTH = 60;
export const UNIT_MAX_LENGTH = 12;
export const UNSAVED_PAINTING_KEY = 'unsaved-painting';
export const DISCARD_CHANGES_QUESTION = { title: 'Discard your changes?', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true };

export const USUAL_WASTE_TEXT = '5';
const MAX_TYPED_NUMBER = 1_000_000;
const DECIMAL_SCALE = 10_000;
const KEY_ID_LENGTH = 8;
const LIVE_PROBLEM_PREFIXES = ['shows', 'starts:', 'materials:', 'parts:', 'waste:'];

export interface NumberDraft { key: string; label: string; unit: string; startsText: string }
export interface FormulaDraft extends Omit<MaterialFormula, 'wastePercent'> { wasteText: string | null }
export interface SelectionDraft { name: string; subCategories: string[]; measurements: NumberDraft[]; formulas: FormulaDraft[] }
export interface SelectionEntry { selectionKey: string; draft: SelectionDraft }
export interface OpenedSelection extends SelectionEntry { saved: { id: string; version: number } | null; startedAs: SelectionDraft }
export type Problems = Readonly<Record<string, string>>;
type TypedReading = ReturnType<typeof parseTypedAmount>;

export const newKey = (prefix: 'n' | 'f' | 's'): string => `${prefix}_${crypto.randomUUID().slice(0, KEY_ID_LENGTH)}`;

export function toDraft({ name, subCategories, measurements, formulas }: MaterialCalculation): SelectionDraft {
  return {
    name,
    subCategories: [...subCategories],
    measurements: measurements.map(({ key, label, unit, startsAt }) => ({ key, label, unit, startsText: startsAt === null ? '' : String(startsAt) })),
    formulas: formulas.map(({ id, subCategories: materialCodes, parts, wastePercent }) => ({
      id, subCategories: [...materialCodes], parts: parts.map((part) => ({ ...part })), wasteText: wastePercent > 0 ? String(wastePercent) : null,
    })),
  };
}

export function blankFormula(firstNumberKey: string | undefined): FormulaDraft {
  return {
    id: newKey('f'), subCategories: [], wasteText: null,
    parts: firstNumberKey ? [{ sign: '+', key: firstNumberKey }, { sign: '/', key: SKU_COVERS_KEY }] : [],
  };
}

export function nextFormula({ measurements, formulas }: SelectionDraft): FormulaDraft {
  const first = formulas.at(0);
  if (!first) return blankFormula(measurements.at(0)?.key);
  return { id: newKey('f'), subCategories: [], wasteText: null, parts: first.parts.map((part) => ({ ...part })) };
}

export const startWithPlus = (parts: readonly FormulaPart[]): FormulaPart[] => (
  parts.map((part, position) => (position === 0 ? { ...part, sign: '+' } : part))
);

function dropNumberParts(parts: FormulaPart[], removedKeys: readonly string[]): FormulaPart[] {
  const kept = parts.filter(({ key }) => !removedKeys.includes(key));
  if (kept.length === parts.length) return parts;
  return kept.every(({ key }) => key === SKU_COVERS_KEY) ? [] : startWithPlus(kept);
}

export function withMeasurements(draft: SelectionDraft, measurements: NumberDraft[]): SelectionDraft {
  const removedKeys = draft.measurements.map(({ key }) => key).filter((key) => !measurements.some((measurement) => measurement.key === key));
  const firstAddedKey = draft.measurements.length ? undefined : measurements.at(0)?.key;
  const formulas = draft.formulas.map((formula) => {
    const parts = dropNumberParts(formula.parts, removedKeys);
    return { ...formula, parts: firstAddedKey && !parts.length ? blankFormula(firstAddedKey).parts : parts };
  });
  return { ...draft, measurements, formulas };
}

export function openNewSelection(shownSubCategory: string | undefined): OpenedSelection {
  const areaKey = newKey('n');
  const draft: SelectionDraft = {
    name: '',
    subCategories: shownSubCategory ? [shownSubCategory] : [],
    measurements: [{ key: areaKey, label: 'Area', unit: 'sqft', startsText: '' }],
    formulas: [blankFormula(areaKey)],
  };
  return { selectionKey: newKey('s'), saved: null, draft, startedAs: draft };
}

export function listSelections(calculations: readonly SavedMaterialCalculation[], opened: SelectionEntry | null): SelectionEntry[] {
  const entries: SelectionEntry[] = calculations.map((calculation) => ({ selectionKey: calculation.id, draft: toDraft(calculation) }));
  if (!findPaintingCalculation(calculations)) entries.unshift({ selectionKey: UNSAVED_PAINTING_KEY, draft: toDraft(DEFAULT_PAINTING) });
  if (!opened) return entries;
  const openedEntry = { selectionKey: opened.selectionKey, draft: opened.draft };
  return entries.some(({ selectionKey }) => selectionKey === opened.selectionKey)
    ? entries.map((entry) => (entry.selectionKey === opened.selectionKey ? openedEntry : entry))
    : [...entries, openedEntry];
}

export function openSelection(calculation: SavedMaterialCalculation): OpenedSelection {
  const draft = toDraft(calculation);
  return { selectionKey: calculation.id, saved: { id: calculation.id, version: calculation.version }, draft, startedAs: draft };
}

export function openListed(calculations: readonly SavedMaterialCalculation[], wantedKey?: string): OpenedSelection {
  const painting = findPaintingCalculation(calculations);
  const wanted = calculations.find(({ id }) => id === wantedKey);
  if (wanted) return openSelection(wanted);
  if (painting) return openSelection(painting);
  const draft = toDraft(DEFAULT_PAINTING);
  return { selectionKey: UNSAVED_PAINTING_KEY, saved: null, draft, startedAs: draft };
}

export const hasChanges = ({ draft, startedAs }: OpenedSelection): boolean => JSON.stringify(draft) !== JSON.stringify(startedAs);

function readLimited(typedText: string, name: string, limit: number, tooBig: string): TypedReading {
  const parsed = parseTypedAmount(typedText);
  if (parsed.amount === null) return parsed;
  if (parsed.amount > limit) return { amount: null, message: tooBig };
  const isTooPrecise = Math.round(parsed.amount * DECIMAL_SCALE) / DECIMAL_SCALE !== parsed.amount;
  return isTooPrecise ? { amount: null, message: `${name} can have at most 4 decimal places.` } : parsed;
}

export const readStartsAt = (typedText: string): TypedReading => readLimited(typedText, 'Starts at', MAX_TYPED_NUMBER, 'Starts at can be up to 1,000,000.');
export const readTypedNumber = (typedText: string): TypedReading => readLimited(typedText, 'The number', MAX_TYPED_NUMBER, 'Type a number up to 1,000,000.');
export const readWaste = (typedText: string): TypedReading => readLimited(typedText, 'Waste', MAX_WASTE_PERCENT, 'Type the waste from 0 to 100.');

export function describeConflict(saved: OpenedSelection['saved'], calculations: readonly SavedMaterialCalculation[]): string {
  if (!saved) return '';
  const latest = calculations.find(({ id }) => id === saved.id);
  if (!latest) return 'Someone else deleted this. Press Cancel.';
  return latest.version > saved.version ? 'Someone else changed this. Press Cancel.' : '';
}

export function toCalculation({ name, subCategories, measurements, formulas }: SelectionDraft): MaterialCalculation {
  return {
    name: name.trim(),
    subCategories,
    measurements: measurements.map(({ key, label, unit, startsText }) => ({
      key, label: label.trim(), unit: unit.trim(), startsAt: readStartsAt(startsText).amount,
    })),
    formulas: formulas.map(({ id, subCategories: materialCodes, parts, wasteText }) => ({
      id, subCategories: materialCodes, parts, wastePercent: readWaste(wasteText ?? '').amount ?? 0,
    })),
  };
}

const comparableName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

function findNumberProblems(measurements: readonly NumberDraft[]): Record<string, string> {
  const problems: Record<string, string> = {};
  const earlierNames: string[] = [];
  for (const { key, label, startsText } of measurements) {
    const name = comparableName(label);
    if (!name) problems[`label:${key}`] = 'Type a name.';
    else if (name === SKU_COVERS_LABEL.toLowerCase()) problems[`label:${key}`] = 'This name comes from the SKU. Use another one.';
    else if (earlierNames.includes(name)) problems[`label:${key}`] = 'This name is already used here.';
    earlierNames.push(name);
    const { message } = readStartsAt(startsText);
    if (message) problems[`starts:${key}`] = message;
  }
  return problems;
}

function findFormulaProblems({ id, subCategories, parts, wasteText }: FormulaDraft, numberKeys: readonly string[]): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!subCategories.length) problems[`blankMaterials:${id}`] = 'Add a sub-category.';
  const partsProblem = formulaProblem(parts, numberKeys);
  if (partsProblem) problems[parts.length ? `parts:${id}` : `blankParts:${id}`] = partsProblem;
  const { message: wasteProblem } = readWaste(wasteText ?? '');
  if (wasteProblem) problems[`waste:${id}`] = wasteProblem;
  if (wasteText !== null && !wasteText.trim()) problems[`blankWaste:${id}`] = 'Type the waste, or untick Add waste.';
  return problems;
}

export function findProblems(draft: SelectionDraft, others: readonly SelectionDraft[]): Problems {
  const problems: Record<string, string> = {};
  if (!draft.name.trim()) problems.name = 'Type a name for this selection.';
  else if (others.some(({ name }) => comparableName(name) === comparableName(draft.name))) problems.name = 'Another selection already has this name.';
  const owner = others.find(({ subCategories }) => subCategories.some((code) => draft.subCategories.includes(code)));
  if (!draft.subCategories.length) problems.shows = 'Pick the work this is for.';
  else if (owner) problems.shows = `${owner.name || 'Another selection'} already uses this. Pick another one.`;
  if (!draft.measurements.length) problems.numbers = 'Add at least one number.';
  if (!draft.formulas.length) problems.formulas = 'Add a formula.';
  const repeatedCode = repeatedRawSubCategory(draft.formulas);
  const repeater = draft.formulas.filter(({ subCategories }) => subCategories.some((code) => code === repeatedCode)).at(-1);
  const numberKeys = draft.measurements.map(({ key }) => key);
  Object.assign(problems, findNumberProblems(draft.measurements), ...draft.formulas.map((formula) => findFormulaProblems(formula, numberKeys)));
  if (repeater) problems[`materials:${repeater.id}`] = 'A sub-category is used twice.';
  return problems;
}

export function pickShownProblems(problems: Problems, hasTriedSave: boolean): Problems {
  if (hasTriedSave) return problems;
  return Object.fromEntries(Object.entries(problems).filter(([problemId]) => LIVE_PROBLEM_PREFIXES.some((prefix) => problemId.startsWith(prefix))));
}

export function settingsToTry(draft: SelectionDraft, formulas: readonly FormulaDraft[]): CalculationSettings | null {
  if (!formulas.length || repeatedRawSubCategory(formulas)) return null;
  const numberKeys = draft.measurements.map(({ key }) => key);
  const formulaProblems = formulas.map((formula) => findFormulaProblems(formula, numberKeys));
  const problems = Object.assign(findNumberProblems(draft.measurements), ...formulaProblems);
  if (Object.keys(problems).length) return null;
  const calculation = toCalculation({ ...draft, formulas: [...formulas] });
  return { measurements: calculation.measurements, formulas: calculation.formulas };
}

export function previewGroups({ subCategories, formulas }: SelectionDraft): { previewId: string; formulas: FormulaDraft[] }[] {
  const withMaterials = formulas.filter((formula) => formula.subCategories.length > 0);
  if (subCategories.includes(PAINTING_SUB_CATEGORY)) return [{ previewId: 'painting', formulas: withMaterials }];
  return formulas.map((formula) => ({ previewId: formula.id, formulas: withMaterials.includes(formula) ? [formula] : [] }));
}
