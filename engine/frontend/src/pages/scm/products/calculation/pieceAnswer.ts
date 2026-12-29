import { SKU_COVERS_KEY, solveFormula, type FormulaSettings, type TypedNumbers } from '../../../../vendor/shared/material-formula';

const ROUNDING_TOLERANCE = 1e-9;

export type PieceAnswer =
  | { kind: 'none' }
  | { kind: 'help' | 'warning'; message: string }
  | { kind: 'pieces'; pieceCount: number; exactAmount: number };

export interface TypedEntry { numbers: TypedNumbers; hasRefused: boolean }

const comparableUnit = (unit: string): string => unit.replace(/[\s.]/g, '').toLowerCase();

export function answerPieces(
  settings: FormulaSettings, { covers, coversUnit }: { covers: number | null; coversUnit: string | null }, { numbers, hasRefused }: TypedEntry,
): PieceAnswer {
  if (hasRefused) return { kind: 'none' };
  const [mainNumber] = settings.measurements;
  const usesCovers = settings.formula.parts.some(({ key }) => key === SKU_COVERS_KEY);
  if (usesCovers && !(covers !== null && covers > 0)) {
    return { kind: 'warning', message: 'This SKU has no cover number yet. Add it in SKU master, or untick and type the qty.' };
  }
  if (usesCovers && coversUnit && mainNumber.unit && comparableUnit(coversUnit) !== comparableUnit(mainNumber.unit)) {
    return { kind: 'warning', message: `This SKU covers ${coversUnit}, but ${mainNumber.label} is in ${mainNumber.unit}. Untick and type the qty.` };
  }
  if ((numbers[mainNumber.key] ?? mainNumber.startsAt) === null) return { kind: 'help', message: 'Type the numbers above to get a suggestion.' };
  const result = solveFormula(settings, numbers, covers);
  if (!result.ok) return { kind: 'warning', message: result.message };
  return { kind: 'pieces', pieceCount: Math.ceil(result.amount - ROUNDING_TOLERANCE), exactAmount: result.amount };
}
