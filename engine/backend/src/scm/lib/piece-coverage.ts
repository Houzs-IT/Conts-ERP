import { COVERAGE_UNITS, type PieceCoverage } from '../shared/material-formula';

const COVERAGE_LIMIT = 1e8;
const TYPED_COVERAGE_PATTERN = /^(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?\s*([a-z]+)$/i;

export interface CoverageColumns { piece_covers: number | null; piece_covers_unit: string | null }
export const toCoverageColumns = (coverage: PieceCoverage | null): CoverageColumns => ({ piece_covers: coverage?.amount ?? null, piece_covers_unit: coverage?.unit ?? null });

export function readPieceCoverage(input: unknown): PieceCoverage | null | 'invalid' {
  if (input === null) return null;
  if (typeof input !== 'object') return 'invalid';
  const { amount, unit } = input as Record<string, unknown>;
  const knownUnit = COVERAGE_UNITS.find((candidate) => candidate === unit);
  if (typeof amount !== 'number' || !knownUnit) return 'invalid';
  const roundedAmount = Math.round(amount * 1000) / 1000;
  return roundedAmount > 0 && roundedAmount < COVERAGE_LIMIT ? { amount: roundedAmount, unit: knownUnit } : 'invalid';
}

export function parsePieceCoverage(typedText: string): PieceCoverage | 'invalid' {
  const match = TYPED_COVERAGE_PATTERN.exec(typedText.trim());
  if (!match) return 'invalid';
  const [, wholePart, decimalPart = '', unit] = match;
  return readPieceCoverage({ amount: Number(wholePart.replaceAll(',', '') + decimalPart), unit: unit.toLowerCase() }) ?? 'invalid';
}
