import { solveFormula, usesSkuCovers, type FormulaSettings, type TypedNumbers } from '../../../../vendor/shared/material-formula';

const ROUNDING_TOLERANCE = 1e-9;

export type PieceAnswer =
  | { kind: 'none' }
  | { kind: 'warning'; message: string }
  | { kind: 'pieces'; pieceCount: number; exactAmount: number };

export interface TypedEntry { numbers: TypedNumbers; hasRefused: boolean }

const comparableUnit = (unit: string): string => unit.replace(/[\s.]/g, '').toLowerCase();

export function answerPieces(
  settings: FormulaSettings, { covers, coversUnit }: { covers: number | null; coversUnit: string | null }, { numbers, hasRefused }: TypedEntry,
): PieceAnswer {
  if (hasRefused) return { kind: 'none' };
  const [mainNumber] = settings.measurements;
  const usesCovers = usesSkuCovers(settings.formula.text);
  if (usesCovers && covers !== null && coversUnit && mainNumber.unit && comparableUnit(coversUnit) !== comparableUnit(mainNumber.unit)) {
    return { kind: 'warning', message: `SKU covers ${coversUnit}, not ${mainNumber.unit}. Type the qty.` };
  }
  const result = solveFormula(settings, numbers, covers);
  if (!result.ok) return { kind: 'warning', message: result.message };
  return { kind: 'pieces', pieceCount: Math.ceil(result.amount - ROUNDING_TOLERANCE), exactAmount: result.amount };
}
