export type PiLinePriceComparison = {
  poUnitPriceSen: number | null;
  supplierUnitPriceSen: number;
  diffSen: number | null;
  differs: boolean;
};

export const comparePiLinePrice = (
  supplierUnitPriceSen: number,
  poUnitPriceSen: number | null,
): PiLinePriceComparison => {
  const supplier = Number.isFinite(supplierUnitPriceSen) ? supplierUnitPriceSen : 0;
  if (poUnitPriceSen == null || poUnitPriceSen === 0) {
    return { poUnitPriceSen, supplierUnitPriceSen: supplier, diffSen: null, differs: false };
  }
  const diff = supplier - poUnitPriceSen;
  return {
    poUnitPriceSen,
    supplierUnitPriceSen: supplier,
    diffSen: diff,
    differs: diff !== 0,
  };
};

export const piPriceDifferenceSummary = (
  lines: ReadonlyArray<{ qty?: number | null; supplierUnitPriceSen: number; poUnitPriceSen: number | null }>,
): { linesDiffering: number; totalDiffSen: number } => {
  let linesDiffering = 0;
  let totalDiffSen = 0;
  for (const l of lines) {
    if (l.poUnitPriceSen == null || l.poUnitPriceSen === 0) continue;
    const diff = l.supplierUnitPriceSen - l.poUnitPriceSen;
    if (diff === 0) continue;
    linesDiffering += 1;
    totalDiffSen += diff * (Number(l.qty ?? 0) || 0);
  }
  return { linesDiffering, totalDiffSen };
};

export const defaultPiUnitPriceSen = (poUnitPriceSen: number | null | undefined, grnUnitPriceSen: number | null | undefined): number => {
  if (typeof poUnitPriceSen === 'number' && Number.isFinite(poUnitPriceSen) && poUnitPriceSen > 0) return poUnitPriceSen;
  return typeof grnUnitPriceSen === 'number' && Number.isFinite(grnUnitPriceSen) ? grnUnitPriceSen : 0;
};
