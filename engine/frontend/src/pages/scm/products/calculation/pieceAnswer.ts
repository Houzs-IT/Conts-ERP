import { solveFormula, type FormulaSettings, type TypedNumbers } from '../../../../vendor/shared/material-formula';

const ROUNDING_TOLERANCE = 1e-9;

export type PieceAnswer =
  | { kind: 'none' }
  | { kind: 'warning'; message: string }
  | { kind: 'pieces'; pieceCount: number; exactAmount: number };

export interface TypedEntry { numbers: TypedNumbers; hasRefused: boolean }

export function answerPieces(settings: FormulaSettings, { numbers, hasRefused }: TypedEntry): PieceAnswer {
  if (hasRefused) return { kind: 'none' };
  const result = solveFormula(settings, numbers);
  if (!result.ok) return { kind: 'warning', message: result.message };
  return { kind: 'pieces', pieceCount: Math.ceil(result.amount - ROUNDING_TOLERANCE), exactAmount: result.amount };
}
