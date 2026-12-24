import { isConditionToken, parseCondition, rowMatchesCondition, type Condition } from "./dataTableConditionFilters";

export type CellValue = string | number | boolean | null | undefined;

export type RowRuleColumn<T> = {
  key: string;
  getValue?: (row: T) => CellValue;
  sortValue?: (row: T) => CellValue;
  sortCompare?: (a: T, b: T) => number;
  dateValue?: (row: T) => string | null | undefined;
  numberValue?: (row: T) => number | null | undefined;
  getFilterValues?: (row: T) => (string | number | null | undefined)[];
  filterSeedValues?: readonly CellValue[];
  filterCounts?: readonly (readonly [string, number])[];
  disableSort?: boolean;
};

export function filterKeyOf(v: unknown): string {
  if (v == null || v === "") return "—";
  return String(v);
}

export function filterKeysOf(vs: readonly unknown[]): string[] {
  const keys = vs.map(filterKeyOf).filter((k) => k !== "—");
  return keys.length ? [...new Set(keys)] : ["—"];
}

export function compareValues(a: CellValue, b: CellValue): number {
  const aNull = a == null || a === "";
  const bNull = b == null || b === "";
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  const as = String(a).toLowerCase();
  const bs = String(b).toLowerCase();
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

export function applyColumnFilters<T>(
  rows: T[],
  colFilters: Readonly<Record<string, readonly string[]>>,
  columns: readonly RowRuleColumn<T>[],
): T[] {
  const active = Object.entries(colFilters).filter(([, vals]) => vals.length > 0);
  if (active.length === 0) return rows;
  const getters = active
    .map(([key, vals]) => {
      const col = columns.find((c) => c.key === key);
      if (!col || (!col.getValue && !col.dateValue && !col.numberValue)) return null;
      const plain = vals.filter((v) => !isConditionToken(v));
      const conditions = vals
        .map(parseCondition)
        .filter((c): c is Condition => c !== null);
      const values = col.getFilterValues
        ? (r: T) => filterKeysOf(col.getFilterValues!(r))
        : (r: T) => [filterKeyOf(col.getValue?.(r))];
      const allowed = new Set(plain);
      return (r: T) =>
        (allowed.size === 0 || values(r).some((v) => allowed.has(v))) &&
        conditions.every((c) => rowMatchesCondition(r, c, col));
    })
    .filter((g): g is (r: T) => boolean => g !== null);
  if (getters.length === 0) return rows;
  return rows.filter((r) => getters.every((g) => g(r)));
}

export function facetedFilterValues<T>(
  rows: readonly T[],
  colFilters: Readonly<Record<string, readonly string[]>>,
  col: RowRuleColumn<T>,
  columns: readonly RowRuleColumn<T>[],
): Array<[string, number]> {
  if (!col.getValue) return [];
  const getter = col.getValue;
  const multi = col.getFilterValues;
  const selected = new Set((colFilters[col.key] ?? []).filter((v) => !isConditionToken(v)));
  const otherFilters: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(colFilters)) {
    if (k !== col.key && v.length > 0) otherFilters[k] = [...v];
  }
  const counts = new Map<string, number>(col.filterCounts ?? []);
  if (!col.filterCounts) {
    for (const r of applyColumnFilters([...rows], otherFilters, columns)) {
      for (const k of multi ? filterKeysOf(multi(r)) : [filterKeyOf(getter(r))]) {
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
  }
  const seededKeys = new Set<string>();
  for (const seed of col.filterSeedValues ?? []) {
    const k = filterKeyOf(seed);
    seededKeys.add(k);
    if (!counts.has(k)) counts.set(k, 0);
  }
  for (const v of selected) if (!counts.has(v)) counts.set(v, 0);
  return [...counts.entries()]
    .filter(([k, n]) => n > 0 || seededKeys.has(k) || selected.has(k))
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
}

export function sortTableRows<T>(
  rows: T[],
  sort: { key: string; dir: "asc" | "desc" } | null,
  columns: readonly RowRuleColumn<T>[],
  serverSort: boolean,
  defaultSort: ((a: T, b: T) => number) | null,
): T[] {
  const fallback = () => (defaultSort ? rows.slice().sort(defaultSort) : rows);
  if (!sort) return fallback();
  const col = columns.find((c) => c.key === sort.key);
  if (!col || (!col.getValue && !col.sortCompare)) return fallback();
  const mul = sort.dir === "asc" ? 1 : -1;
  if (col.sortCompare) {
    const cmp = col.sortCompare;
    return rows.slice().sort((a, b) => cmp(a, b) * mul);
  }
  if (serverSort && !col.disableSort) return rows;
  const getter = (col.sortValue ?? col.getValue)!;
  return rows.slice().sort((a, b) => compareValues(getter(a), getter(b)) * mul);
}
