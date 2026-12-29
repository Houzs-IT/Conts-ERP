import { COVERAGE_UNITS, type CoverageUnit, type PieceCoverage } from '../../../vendor/shared/material-formula';
import type { MfgProductRow } from '../../../vendor/scm/lib/mfg-products-queries';
import { parseTypedAmount } from './material-formulas/formulaText';

export const PAINT_SUB_CATEGORY = 'PAINT_SEALANT';

export interface CoverageDraft { amountText: string; unit: CoverageUnit }
type CoverageColumns = Pick<MfgProductRow, 'piece_covers' | 'piece_covers_unit'>;

export const coverageOf = ({ piece_covers: amount, piece_covers_unit: unit }: CoverageColumns): PieceCoverage | null => (amount && unit ? { amount: Number(amount), unit } : null);
export const describeCoverage = (sku: CoverageColumns): string => {
  const coverage = coverageOf(sku);
  return coverage ? `${coverage.amount} ${coverage.unit}` : '';
};
export const startCoverageDraft = (coverage: PieceCoverage | null): CoverageDraft => ({ amountText: coverage ? String(coverage.amount) : '', unit: coverage?.unit ?? COVERAGE_UNITS[0] });
export function readCoverageDraft({ amountText, unit }: CoverageDraft): { coverage: PieceCoverage | null; message: string } {
  const { amount: typedAmount, message } = parseTypedAmount(amountText);
  const amount = typedAmount === null ? null : Math.round(typedAmount * 1000) / 1000;
  if (amount === 0) return { coverage: null, message: 'Type a number above 0, or leave it blank.' };
  return { coverage: amount === null ? null : { amount, unit }, message };
}
