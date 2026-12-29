/* Names the column funnels and the search text that hide every row of a table: a remembered funnel used to leave the page's
   own "nothing here" text on a list that had rows. */
import { headerLabel } from "../lib/columnHeaderLabel";
import { fmtDate } from "../vendor/shared/format";
import { isConditionToken, parseCondition, DATE_PRESETS } from "./dataTableConditionFilters";

export type ActiveFilter = { key: string; label: string; detail: string };

function describeToken(token: string): string {
  const c = parseCondition(token);
  if (!c) return token;
  if (c.kind === "preset") return DATE_PRESETS.find((p) => p.key === c.preset)?.label ?? c.preset;
  if (c.kind === "dateRange") {
    const from = c.from ? fmtDate(c.from) : null;
    const to = c.to ? fmtDate(c.to) : null;
    if (from && to) return from === to ? from : `${from} – ${to}`;
    return from ? `from ${from}` : to ? `until ${to}` : "any date";
  }
  if (c.min != null && c.max != null) return `${c.min} – ${c.max}`;
  return c.min != null ? `at least ${c.min}` : c.max != null ? `at most ${c.max}` : "any number";
}

/** One funnel's allow-list in a few words: conditions spelled out, ticked
 *  values listed up to two, then counted. */
export function describeFilterValues(values: readonly string[]): string {
  const conditions = values.filter(isConditionToken).map(describeToken);
  const plain = values.filter((v) => !isConditionToken(v)).map((v) => (v === "—" ? "(blank)" : v));
  const ticked = plain.length === 0 ? [] : plain.length <= 2 ? [plain.join(", ")] : [`${plain.length} values`];
  return [...conditions, ...ticked].join("; ");
}

/** The funnels that are set, named by their header label, in column order.
 *  A remembered key whose column no longer exists filters nothing, so it is
 *  left out rather than reported. */
export function activeFilterSummary(
  colFilters: Readonly<Partial<Record<string, readonly string[]>>>,
  columns: readonly { key: string; label: string }[],
): ActiveFilter[] {
  return columns
    .filter((c) => (colFilters[c.key]?.length ?? 0) > 0)
    .map((c) => ({ key: c.key, label: headerLabel(c.label), detail: describeFilterValues(colFilters[c.key] ?? []) }));
}

/** The empty-state text when rows exist but the funnels / search hide them all. */
export function FilteredEmptyNotice({
  hiddenCount,
  filters,
  query,
  onClear,
}: {
  hiddenCount: number;
  filters: readonly ActiveFilter[];
  query: string | null;
  onClear: () => void;
}) {
  const parts = [
    ...filters.map((f) => `${f.label} (${f.detail})`),
    ...(query ? [`search "${query}"`] : []),
  ];
  return (
    <span data-testid="filtered-empty" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <span className="text-ink-secondary">
        {hiddenCount.toLocaleString()} {hiddenCount === 1 ? "row" : "rows"} hidden by your filters: {parts.join(", ")}.
      </span>
      <button type="button" onClick={onClear} className="font-medium text-primary underline underline-offset-2 hover:text-accent">
        Clear filters
      </button>
    </span>
  );
}
