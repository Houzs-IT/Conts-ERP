import { describeWorking, type FormulaSettings } from '../../../vendor/shared/material-formula';
import type { PaintMeasure, PaintSuggestion } from './paintLineTypes';
import { litreText } from './paintText';

export function workingText(
  settings: FormulaSettings, { numbers, sparePercent }: PaintMeasure, { beforeWasteLitres, coveragePerLitre, exactLitres }: PaintSuggestion,
): string {
  if (beforeWasteLitres === null) return '';
  return `${describeWorking(settings, numbers, coveragePerLitre, sparePercent)} = ${litreText(exactLitres)} L`;
}
