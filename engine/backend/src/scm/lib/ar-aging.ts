export const OUTSTANDING_MODULES = [
  "po",
  "grn",
  "pi",
  "pr",
  "so",
  "do",
  "si",
] as const;

export type OutstandingModule = (typeof OUTSTANDING_MODULES)[number];

export interface OutstandingSummaryEntry {
  count: number;
  total_sen: number;
  total_outstanding_sen: number;
}

export type OutstandingSummary = Record<string, OutstandingSummaryEntry>;

export function emptyOutstandingSummary(): OutstandingSummary {
  const summary: OutstandingSummary = {};
  for (const m of OUTSTANDING_MODULES) {
    summary[m] = { count: 0, total_sen: 0, total_outstanding_sen: 0 };
  }
  return summary;
}

export interface AgingMvRow {
  module: string;
  cnt: number | string;
  total_sen: number | string;
  total_outstanding_sen: number | string;
}

export function reduceAgingSnapshot(rows: AgingMvRow[]): OutstandingSummary {
  const summary = emptyOutstandingSummary();
  for (const r of rows) {
    const entry = summary[r.module];
    if (!entry) continue;
    entry.count += Number(r.cnt);
    entry.total_sen += Number(r.total_sen);
    entry.total_outstanding_sen += Number(r.total_outstanding_sen);
  }
  return summary;
}
