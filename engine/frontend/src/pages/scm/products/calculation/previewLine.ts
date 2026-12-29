import type { FormulaSettings } from '../../../../vendor/shared/material-formula';
import { changeMeasure, changeNumber, changePaint } from '../../paint/paintLineDraft';
import type { PaintCatalog, PaintLineDraft, PaintOption } from '../../paint/paintLineTypes';

export function pickStartingPaint(paints: readonly PaintOption[]): PaintOption {
  return paints.find(({ coveragePerLitre, tins }) => coveragePerLitre && tins.some(({ isPriced }) => isPriced)) ?? paints[0];
}

export function describeShownMaterials({ paints, pieces, rawMaterialCount }: PaintCatalog, isPainting: boolean): string {
  const shownCount = paints.length + (isPainting ? 0 : pieces.length);
  const sentence = `Staff only see these ${shownCount} of ${rawMaterialCount} raw materials on the order line.`;
  if (!isPainting || pieces.length === 0) return sentence;
  const hidden = pieces.length === 1 ? '1 has no tin size, like 5L, so it stays hidden' : `${pieces.length} have no tin size, like 5L, so they stay hidden`;
  return `${sentence} ${hidden}. Add the size in SKU master.`;
}

export function adjustPreviewLine(line: PaintLineDraft, before: FormulaSettings, { paints, settings }: PaintCatalog): PaintLineDraft {
  const hasNewWaste = before.formula.wastePercent !== settings.formula.wastePercent;
  const rows = line.rows.map((row) => {
    const moved = paints.some(({ key }) => key === row.key) || !paints.length ? row : changePaint(row, pickStartingPaint(paints).key);
    const wasted = hasNewWaste ? changeMeasure(moved, { sparePercent: String(settings.formula.wastePercent) }, settings) : moved;
    return settings.measurements.reduce((changed, { key, startsAt }) => (
      before.measurements.find((measurement) => measurement.key === key)?.startsAt === startsAt
        ? changed
        : changeNumber(changed, key, startsAt === null ? '' : String(startsAt), settings)
    ), wasted);
  });
  return { ...line, rows };
}
