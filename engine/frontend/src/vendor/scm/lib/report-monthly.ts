import type { LaidNode } from './report-layout';
import { flattenLaid } from './report-layout';

export type FlatLine = {
  id: string;
  label: string;
  kind: 'block' | 'category' | 'row' | 'unassigned' | 'total' | 'net' | 'memo';
  depth: number;
  amountSen: number;
  pct: number | null;
  code?: string;
};

export type MonthlyCell = { amountSen: number; pct: number | null };
export type MonthlyLine = Omit<FlatLine, 'amountSen' | 'pct'> & { cells: Partial<Record<string, MonthlyCell>> };

export type MonthColumn = { key: string; label: string; from: string; to: string; cumulative: boolean };

const pad = (n: number): string => String(n).padStart(2, '0');

export const monthEnd = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${pad(last)}`;
};
export const monthStartOf = (ym: string): string => `${ym}-01`;

export const monthBefore = (ym: string, back: number): string => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};

export const monthsBack = (latest: string, count: number, start: string | null = null): string[] =>
  Array.from({ length: Math.max(1, count) }, (_, i) => monthBefore(latest, i))
    .filter((ym, i) => i === 0 || !start || monthEnd(ym) >= start);

export const monthLabel = (ym: string): string => {
  const [y, m] = ym.split('-');
  return y && m ? `${m}/${y}` : ym;
};

export const monthColumns = (latest: string, count: number, withCumulative: boolean, start: string | null = null): MonthColumn[] => {
  const months = monthsBack(latest, count, start);
  const oldest = months[months.length - 1]!;
  const from = (ym: string): string => (start && start > monthStartOf(ym) && start <= monthEnd(ym) ? start : monthStartOf(ym));
  const cols: MonthColumn[] = months.map((ym) => ({ key: ym, label: monthLabel(ym), from: from(ym), to: monthEnd(ym), cumulative: false }));
  if (withCumulative) {
    cols.unshift({ key: 'cumulative', label: `Cumulative ${monthLabel(oldest)} – ${monthLabel(latest)}`, from: from(oldest), to: monthEnd(latest), cumulative: true });
  }
  return cols;
};

export const treeLines = (nodes: LaidNode[], depth = 1): FlatLine[] =>
  flattenLaid(nodes, depth).map(({ node, depth: d }) => ({
    id: node.id, label: node.label, kind: node.kind === 'account' ? 'row' : node.kind === 'subtotal' ? 'net' : node.kind, depth: d, amountSen: node.amountSen, pct: node.pct,
    ...(node.code ? { code: node.code } : {}),
  }));

export const fixedLine = (id: string, label: string, kind: FlatLine['kind'], amountSen: number, pct: number | null): FlatLine =>
  ({ id, label, kind, depth: 0, amountSen, pct });

export function mergeColumns(columns: Array<{ key: string; lines: FlatLine[] }>): MonthlyLine[] {
  const out: MonthlyLine[] = [];
  const at = new Map<string, MonthlyLine>();
  for (const col of columns) {
    let prevId: string | null = null;
    for (const l of col.lines) {
      let line = at.get(l.id);
      if (!line) {
        line = { id: l.id, label: l.label, kind: l.kind, depth: l.depth, cells: {}, ...(l.code ? { code: l.code } : {}) };
        at.set(l.id, line);
        const after = prevId ? out.findIndex((x) => x.id === prevId) : -1;
        out.splice(after + 1, 0, line);
      }
      line.cells[col.key] = { amountSen: l.amountSen, pct: l.pct };
      prevId = l.id;
    }
  }
  return out;
}

export const monthlyLinesAtLevel = (lines: MonthlyLine[], level: number | 'all'): MonthlyLine[] =>
  level === 'all' ? lines : lines.filter((l) => l.depth <= level);

export const monthlyDepth = (lines: MonthlyLine[]): number => lines.reduce((d, l) => Math.max(d, l.depth), 0);

type PnlLike = {
  layout: { baseSen: number | null; tradingIncome: LaidNode[]; costOfSales: LaidNode[]; otherIncome: LaidNode[]; expenses: LaidNode[]; taxation: LaidNode[] };
  taxation?: unknown[];
  totals: { tradingIncomeSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number; expensesSen: number; profitBeforeTaxSen?: number; taxationSen?: number; netProfitSen: number };
};

const pctOfBase = (sen: number, base: number | null): number | null => (base === null || base === 0 ? null : Math.round((sen / base) * 1000) / 10);

export const pnlLines = (r: PnlLike): FlatLine[] => {
  const b = r.layout.baseSen;
  const block = (key: string, title: string, nodes: LaidNode[], totalLabel: string, totalSen: number): FlatLine[] => [
    fixedLine(`blk:${key}`, title, 'block', 0, null),
    ...treeLines(nodes),
    fixedLine(`tot:${key}`, totalLabel, 'total', totalSen, pctOfBase(totalSen, b)),
  ];
  const t = r.totals;
  return [
    ...block('tradingIncome', 'Trading income', r.layout.tradingIncome, 'Total income', t.tradingIncomeSen),
    ...block('costOfSales', 'Cost of sales', r.layout.costOfSales, 'Total cost of sales', t.costOfSalesSen),
    fixedLine('net:gross', 'GROSS PROFIT', 'net', t.grossProfitSen, pctOfBase(t.grossProfitSen, b)),
    ...block('otherIncome', 'Other income', r.layout.otherIncome, 'Total other income', t.otherIncomeSen),
    ...block('expenses', 'Expenses', r.layout.expenses, 'Total expenses', t.expensesSen),
    ...((r.taxation?.length ?? 0) > 0 ? [
      fixedLine('net:pbt', 'PROFIT BEFORE TAX', 'net', t.profitBeforeTaxSen ?? t.netProfitSen, pctOfBase(t.profitBeforeTaxSen ?? t.netProfitSen, b)),
      ...block('taxation', 'Taxation', r.layout.taxation, 'Total taxation', t.taxationSen ?? 0),
    ] : []),
    fixedLine('net:net', 'NET PROFIT', 'net', t.netProfitSen, pctOfBase(t.netProfitSen, b)),
  ];
};

type BsLike = {
  layout: { baseSen: number | null; assets: LaidNode[]; liabilities: LaidNode[]; equity: LaidNode[] };
  totals: { assetsSen: number; liabilitiesSen: number; equitySen: number; earningsSen: number; retainedEarningsSen?: number; currentYearEarningsSen?: number; checkSen: number };
};

export const balanceSheetLines = (r: BsLike): FlatLine[] => {
  const b = r.layout.baseSen;
  const block = (key: string, title: string, nodes: LaidNode[], totalLabel: string, totalSen: number): FlatLine[] => [
    fixedLine(`blk:${key}`, title, 'block', 0, null),
    ...treeLines(nodes),
    fixedLine(`tot:${key}`, totalLabel, 'total', totalSen, pctOfBase(totalSen, b)),
  ];
  const t = r.totals;
  return [
    ...block('assets', 'Assets', r.layout.assets, 'Total assets', t.assetsSen),
    ...block('liabilities', 'Liabilities', r.layout.liabilities, 'Total liabilities', t.liabilitiesSen),
    ...block('equity', 'Equity', r.layout.equity, 'Total equity', t.equitySen),
    fixedLine('row:retained', 'Retained earnings', 'row', t.retainedEarningsSen ?? 0, pctOfBase(t.retainedEarningsSen ?? 0, b)),
    fixedLine('row:earnings', 'Profit this year', 'row', t.currentYearEarningsSen ?? t.earningsSen, pctOfBase(t.currentYearEarningsSen ?? t.earningsSen, b)),
    fixedLine('net:check', t.checkSen === 0 ? 'Total liabilities and equity (balanced)' : 'Out of balance by', 'net', t.checkSen === 0 ? t.assetsSen : t.checkSen, t.checkSen === 0 ? pctOfBase(t.assetsSen, b) : null),
  ];
};

type PerfLike = {
  groups: Array<{ key: string; label: string; salesSen: number; cogsSen: number; gpSen: number; gpPct: number | null }>;
  totals: { salesSen: number; cogsSen: number; gpSen: number; gpPct: number | null };
};
export type PerfSummaryLike = { id?: string; kind: 'total' | 'category' | 'row' | 'net'; label: string; amountSen: number; pct: number | null; depth: number };

export const performanceLines = (r: PerfLike, summary: PerfSummaryLike[]): FlatLine[] => {
  const base = r.totals.salesSen > 0 ? r.totals.salesSen : null;
  const per = (key: string, title: string, pick: (g: PerfLike['groups'][number]) => number, totalSen: number, pctOf: (g: PerfLike['groups'][number]) => number | null, totalPct: number | null): FlatLine[] => [
    fixedLine(`blk:${key}`, title, 'block', 0, null),
    ...r.groups.map((g): FlatLine => ({ id: `${key}:${g.key}`, label: g.label, kind: 'row', depth: 1, amountSen: pick(g), pct: pctOf(g) })),
    fixedLine(`tot:${key}`, `Total ${title.toLowerCase()}`, 'total', totalSen, totalPct),
  ];
  return [
    ...per('sales', 'Sales', (g) => g.salesSen, r.totals.salesSen, (g) => pctOfBase(g.salesSen, base), pctOfBase(r.totals.salesSen, base)),
    ...per('cogs', 'Cost of sales', (g) => g.cogsSen, r.totals.cogsSen, (g) => pctOfBase(g.cogsSen, base), pctOfBase(r.totals.cogsSen, base)),
    ...per('gp', 'Gross profit by group', (g) => g.gpSen, r.totals.gpSen, (g) => g.gpPct, r.totals.gpPct),
    ...summary.map((l, i): FlatLine => ({ id: l.id ?? `sum:${i}:${l.label}`, label: l.label, kind: l.kind === 'net' ? 'net' : l.kind, depth: l.depth, amountSen: l.amountSen, pct: l.pct })),
  ];
};

type RpLike = {
  layout: { tree: LaidNode[]; inSen: number; outSen: number };
  totals: { openingTotalSen: number; receiptsTotalSen: number; paymentsTotalSen: number; closingTotalSen: number };
  card: { takingsSen: number; transitSen: number };
};

export const rpLines = (r: RpLike): FlatLine[] => {
  const t = r.totals;
  const out: FlatLine[] = [];
  for (const n of r.layout.tree) {
    if (n.kind === 'subtotal') { out.push(fixedLine(n.id, n.label, 'net', n.amountSen, null)); continue; }
    out.push(fixedLine(`blk:${n.id}`, n.label, 'block', 0, null));
    out.push(...treeLines(n.children));
    out.push(fixedLine(`tot:${n.id}`, n.totalLabel ?? `Total ${n.label}`, 'total', n.amountSen, n.pct));
  }
  out.push(fixedLine('net:surplus', 'Cash Surplus / (Deficit)', 'net', t.receiptsTotalSen - t.paymentsTotalSen, null));
  out.push(fixedLine('bal:opening', 'Balance b/f', 'total', t.openingTotalSen, null));
  out.push(fixedLine('bal:closing', 'Balance c/f', 'net', t.closingTotalSen, null));
  out.push(fixedLine('memo:card-takings', 'Card takings this period (swiped, not yet in the bank)', 'memo', r.card.takingsSen, null));
  out.push(fixedLine('memo:card-transit', 'Card money in transit at period end', 'memo', r.card.transitSen, null));
  return out;
};

const csvCell = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const monthlyCsv = (title: string, columns: MonthColumn[], lines: MonthlyLine[], showPct: boolean, fmt: (sen: number) => string, fmtPct: (pct: number | null) => string): string => {
  const head = [title, ...columns.map((c) => c.label)];
  const rows = lines.map((l) => [
    `${'  '.repeat(Math.max(0, l.depth - 1))}${l.label}`,
    ...columns.map((c) => {
      const cell = l.cells[c.key];
      if (!cell || l.kind === 'block') return '';
      return showPct ? fmtPct(cell.pct) : fmt(cell.amountSen);
    }),
  ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
};
