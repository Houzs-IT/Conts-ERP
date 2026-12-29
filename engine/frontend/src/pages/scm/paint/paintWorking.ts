import { describeFormula, SKU_COVERS_KEY, SKU_COVERS_LABEL, type FormulaSettings } from '../../../vendor/shared/material-formula';
import type { PaintMeasure, PaintSuggestion } from './paintLineTypes';
import { litreText } from './paintText';

export function workingText(
  { measurements, formula }: FormulaSettings, { numbers, sparePercent }: PaintMeasure, suggestion: PaintSuggestion,
): string {
  const { beforeWasteLitres, coveragePerLitre, exactLitres } = suggestion;
  if (beforeWasteLitres === null) return '';
  const nameWithAmount = (key: string): string => {
    if (key === SKU_COVERS_KEY) return `${SKU_COVERS_LABEL} ${litreText(coveragePerLitre ?? 0)}`;
    const measurement = measurements.find((candidate) => candidate.key === key);
    return `${measurement?.label ?? key} ${litreText(numbers[key] ?? measurement?.startsAt ?? 0)}`;
  };
  const steps = describeFormula(formula.parts, nameWithAmount);
  const waste = sparePercent > 0 ? `, + ${litreText(sparePercent)}% waste = ${litreText(exactLitres)} L` : '';
  return `${steps} = ${litreText(beforeWasteLitres)} L${waste}`;
}
