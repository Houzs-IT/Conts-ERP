import { matchesProductQuery, type MfgProductRow } from "../../vendor/scm/lib/mfg-products-queries";
import { RENOVATION_GROUPS, categoryGroupOf, type CatalogGroup } from "../../vendor/shared/renovation-catalog";

export type PickRow = Pick<MfgProductRow, "id" | "code" | "name" | "category" | "description" | "barcode" | "status" | "sell_price_sen"> &
  Partial<Pick<MfgProductRow, "category_group" | "sub_category" | "primaryThumbUrl" | "primaryPhotoUrl">>;

export function groupOfRow(r: Pick<PickRow, "category" | "category_group">): CatalogGroup | null {
  return categoryGroupOf(r.category_group ?? null) ?? categoryGroupOf(r.category);
}

export function pickGroups(rows: readonly PickRow[], current: string, groups: ReadonlyArray<{ code: string; label: string }> = RENOVATION_GROUPS): Array<{ code: CatalogGroup; label: string; count: number }> {
  const n = new Map<CatalogGroup, number>();
  for (const r of rows) {
    if (!offered(r, current)) continue;
    const g = groupOfRow(r);
    if (g) n.set(g, (n.get(g) ?? 0) + 1);
  }
  return groups.filter((g) => n.has(g.code as CatalogGroup)).map((g) => ({ code: g.code as CatalogGroup, label: g.label, count: n.get(g.code as CatalogGroup) ?? 0 }));
}

function offered(r: PickRow, current: string): boolean {
  return r.code !== current && String(r.status).toUpperCase() === "ACTIVE";
}

export function pickRows(rows: readonly PickRow[], opts: { current: string; group: CatalogGroup | null; query: string }): PickRow[] {
  const q = opts.query.trim();
  return rows
    .filter((r) => offered(r, opts.current))
    .filter((r) => (q ? matchesProductQuery(r, q) : opts.group === null || groupOfRow(r) === opts.group))
    .sort((a, b) => a.code.localeCompare(b.code));
}
