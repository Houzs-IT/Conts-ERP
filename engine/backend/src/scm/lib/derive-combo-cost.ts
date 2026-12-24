export type SupplierComboCost = {
  supplier_id: string;
  is_main_supplier?: boolean | null;
  prices_by_height: Record<string, number | null> | null;
};

function dearestCell(grid: Record<string, number | null> | null | undefined): number {
  let max = 0;
  for (const v of Object.values(grid ?? {})) {
    const n = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

/**
 * The WHOLE `prices_by_height` cost grid of the most-expensive supplier combo,
 * or null when there are no supplier combos. Ties (equal dearest cell) break to
 * the main supplier, then the lexically smaller `supplier_id`, so the choice is
 * deterministic and a stored derived grid cannot flip on a re-run.
 *
 * Whole-set (not per-cell max): the returned grid is exactly one supplier's, so
 * it matches a PO raised at that supplier — never a franken-grid.
 */
export function deriveMasterComboCostFromSuppliers(
  supplierCombos: readonly SupplierComboCost[],
): Record<string, number | null> | null {
  return pickDearestSupplierCombo(supplierCombos)?.prices_by_height ?? null;
}

export function pickDearestSupplierCombo(
  supplierCombos: readonly SupplierComboCost[],
): { supplierId: string; prices_by_height: Record<string, number | null> } | null {
  if (supplierCombos.length === 0) return null;
  let best = supplierCombos[0];
  let bestDear = dearestCell(best.prices_by_height);
  for (const c of supplierCombos.slice(1)) {
    const d = dearestCell(c.prices_by_height);
    const better =
      d > bestDear ||
      (d === bestDear &&
        ((Boolean(c.is_main_supplier) && !best.is_main_supplier) ||
          (Boolean(c.is_main_supplier) === Boolean(best.is_main_supplier) && c.supplier_id < best.supplier_id)));
    if (better) {
      best = c;
      bestDear = d;
    }
  }
  return { supplierId: best.supplier_id, prices_by_height: best.prices_by_height ?? {} };
}

export function comboCostChanged(
  current: Record<string, number | null> | null | undefined,
  derived: Record<string, number | null> | null | undefined,
): boolean {
  const norm = (g: Record<string, number | null> | null | undefined) => {
    const m: Record<string, number> = {};
    for (const [k, v] of Object.entries(g ?? {})) m[k] = Number(v ?? 0);
    return JSON.stringify(Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1))));
  };
  return norm(current) !== norm(derived);
}
