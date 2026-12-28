import { fmtSenPlain } from '../../shared/format';
import { flattenLaid, fmtPct, linesVisible, type LaidNode } from './report-layout';
import type { FlatLine, MonthColumn, MonthlyLine } from './report-monthly';
import type { RpReport } from './rp-report-queries';
import { performanceNotes, performanceSummaryLines, type PerformanceReport } from './performance-report-queries';

export type SheetRowKind = 'block' | 'category' | 'row' | 'unassigned' | 'total' | 'net' | 'memo';
export type SheetColumn = {
  label: string;
  kind: 'amount' | 'pct' | 'text';
  beside?: boolean;
  edge?: boolean;
};
export type SheetValue = number | string | null;
export type SheetRow = { kind: SheetRowKind; depth: number; label: string; cells: SheetValue[] };
export type SheetTable = {
  columns: SheetColumn[];
  rows: SheetRow[];
  title?: string;
  side?: boolean;
};
export type ReportSheet = {
  title: string;
  subtitle: string;
  meta: Array<{ label: string; value: string }>;
  tables: SheetTable[];
  notes?: string[];
  fmt?: (sen: number) => string;
};

export const sheetText = (col: SheetColumn, v: SheetValue, fmt: (sen: number) => string = fmtSenPlain): string =>
  (v === null ? '-' : typeof v === 'string' ? v : col.kind === 'pct' ? fmtPct(v) : fmt(v));

export const AMOUNT_COLUMN = (label = 'Amount'): SheetColumn => ({ label, kind: 'amount' });
export const PCT_COLUMN = (label: string): SheetColumn => ({ label, kind: 'pct' });

export const statementRows = (lines: FlatLine[]): SheetRow[] =>
  lines.map((l) => ({ kind: l.kind, depth: l.depth, label: l.label, cells: l.kind === 'block' ? [] : [l.amountSen, l.pct] }));

export const statementTable = (lines: FlatLine[], pctTitle: string): SheetTable =>
  ({ columns: [AMOUNT_COLUMN(), PCT_COLUMN(pctTitle)], rows: statementRows(lines) });

export type CashFlowSheetOptions = {
  columns?: string[];
  level?: number | 'all';
  open?: Record<string, boolean>;
};

export function cashFlowTable(r: RpReport, opts: CashFlowSheetOptions = {}): SheetTable {
  const codes = opts.columns ?? [];
  const level = opts.level ?? 'all';
  const open = opts.open ?? {};
  const named = r.columns.filter((c) => codes.includes(c.code));
  const columns: SheetColumn[] = [
    ...named.map((c): SheetColumn => ({ label: `${c.code} ${c.name}`, kind: 'amount' })),
    AMOUNT_COLUMN('Total'),
    PCT_COLUMN('%'),
  ];
  const cellsOf = (per: Record<string, number> | undefined, total: number, pct: number | null): SheetValue[] =>
    [...named.map((c) => { const v = per?.[c.code] ?? 0; return v === 0 ? null : v; }), total, pct];
  const rows: SheetRow[] = [];
  for (const n of r.layout.tree) {
    if (n.kind === 'subtotal') { rows.push({ kind: 'net', depth: 0, label: n.label, cells: cellsOf(n.cells, n.amountSen, null) }); continue; }
    rows.push({ kind: 'block', depth: 0, label: n.label, cells: [] });
    const lines = flattenLaid(n.children).map(({ node, depth }) => ({ id: node.id, depth, node }));
    for (const { node, depth } of linesVisible(lines, level, open)) {
      rows.push({ kind: node.kind === 'account' ? 'row' : node.kind === 'unassigned' ? 'unassigned' : 'category', depth, label: node.label, cells: cellsOf(node.cells, node.amountSen, node.pct) });
    }
    rows.push({ kind: 'total', depth: 0, label: n.totalLabel ?? `Total ${n.label}`, cells: cellsOf(n.cells, n.amountSen, n.pct) });
  }
  const surplusPer = Object.fromEntries(r.columns.map((c) => [c.code, (r.totals.receipts[c.code] ?? 0) - (r.totals.payments[c.code] ?? 0)]));
  rows.push({ kind: 'net', depth: 0, label: 'Cash Surplus / (Deficit)', cells: cellsOf(surplusPer, r.totals.receiptsTotalSen - r.totals.paymentsTotalSen, null) });
  rows.push({ kind: 'total', depth: 0, label: 'Balance b/f', cells: cellsOf(r.opening, r.totals.openingTotalSen, null) });
  rows.push({ kind: 'net', depth: 0, label: 'Balance c/f', cells: cellsOf(r.totals.closing, r.totals.closingTotalSen, null) });
  return { columns, rows };
}

export type PerformanceSheetOptions = { level?: number | 'all'; open?: Record<string, boolean> };

export function performanceTables(r: PerformanceReport, opts: PerformanceSheetOptions = {}): { tables: SheetTable[]; notes: string[] } {
  const groups: SheetTable = {
    columns: [AMOUNT_COLUMN('Sales'), AMOUNT_COLUMN('Cost of sales'), AMOUNT_COLUMN('Gross profit'), PCT_COLUMN('GP %')],
    rows: [
      ...r.groups.map((g): SheetRow => ({ kind: 'row', depth: 0, label: g.label, cells: [g.salesSen, g.cogsSen, g.gpSen, g.gpPct] })),
      { kind: 'total', depth: 0, label: 'Total', cells: [r.totals.salesSen, r.totals.cogsSen, r.totals.gpSen, r.totals.gpPct] },
    ],
  };
  const all = performanceSummaryLines(r);
  const summary: SheetTable = {
    columns: [AMOUNT_COLUMN(), PCT_COLUMN('% of sales')],
    rows: linesVisible(all, opts.level ?? 'all', opts.open ?? {}).map((l): SheetRow => ({ kind: l.kind, depth: l.depth, label: l.label, cells: [l.amountSen, l.pct] })),
  };
  return { tables: [groups, summary], notes: performanceNotes(r) };
}

export function monthlyTable(columns: MonthColumn[], shown: MonthlyLine[], showPct: boolean): SheetTable {
  const cols: SheetColumn[] = columns.flatMap((c): SheetColumn[] => (showPct
    ? [{ label: c.label, kind: 'pct', edge: c.cumulative }]
    : [{ label: c.label, kind: 'amount' }, { label: '%', kind: 'pct', beside: true, edge: c.cumulative }]));
  const rows = shown.map((l): SheetRow => ({
    kind: l.kind, depth: l.depth, label: l.label,
    cells: l.kind === 'block' ? [] : columns.flatMap((c): SheetValue[] => {
      const cell = l.cells[c.key];
      if (!cell) return showPct ? [null] : [null, null];
      return showPct ? [cell.pct] : [cell.amountSen, cell.pct];
    }),
  }));
  return { columns: cols, rows };
}

export const visibleLaid = (nodes: LaidNode[], level: number | 'all', open: Record<string, boolean>): Array<{ node: LaidNode; depth: number }> =>
  linesVisible(flattenLaid(nodes).map(({ node, depth }) => ({ id: node.id, depth, node })), level, open);

export const exportFileName = (report: string, from: string, to: string, ext: 'xlsx' | 'pdf'): string =>
  `${report}-${from}${to && to !== from ? `-to-${to}` : ''}.${ext}`;
