import { settingsForFormula, type FormulaSettings } from '../../../../vendor/shared/material-formula';
import { changeMeasure, changeNumber, changePaint, newPaintRow } from '../../paint/paintLineDraft';
import type { PaintCatalog, PaintLineDraft, PaintOption, PaintRowDraft } from '../../paint/paintLineTypes';

export function pickStartingPaint(paints: readonly PaintOption[]): PaintOption {
  return paints.find(({ coveragePerLitre, tins }) => coveragePerLitre && tins.some(({ isPriced }) => isPriced)) ?? paints[0];
}

export function describeShownMaterials({ paints, pieces, rawMaterialCount }: PaintCatalog, isPainting: boolean): string {
  const shownCount = paints.length + (isPainting ? 0 : pieces.length);
  const sentence = `Shows ${shownCount} of ${rawMaterialCount} raw materials.`;
  return isPainting && pieces.length > 0 ? `${sentence} ${pieces.length} hidden: no tin size.` : sentence;
}

const settingsOfPaint = ({ paints, settings }: PaintCatalog, paintKey: string): FormulaSettings => (
  settingsForFormula(settings, paints.find(({ key }) => key === paintKey)?.formulaId)
);

function adjustRow(row: PaintRowDraft, previous: FormulaSettings, settings: FormulaSettings): PaintRowDraft {
  const wasted = previous.formula.wastePercent === settings.formula.wastePercent
    ? row
    : changeMeasure(row, { sparePercent: newPaintRow(row.id, row.key, settings).sparePercent }, settings);
  return settings.measurements.reduce((changed, { key, startsAt }) => (
    previous.measurements.find((measurement) => measurement.key === key)?.startsAt === startsAt
      ? changed
      : changeNumber(changed, key, startsAt === null ? '' : String(startsAt), settings)
  ), wasted);
}

export function adjustPreviewLine(line: PaintLineDraft, before: PaintCatalog, after: PaintCatalog): PaintLineDraft {
  const { paints } = after;
  const rows = line.rows.map((row) => {
    const moved = paints.some(({ key }) => key === row.key) || !paints.length ? row : changePaint(row, pickStartingPaint(paints).key, after);
    return adjustRow(moved, settingsOfPaint(before, row.key), settingsOfPaint(after, moved.key));
  });
  return { ...line, rows };
}
