// Conts only (not part of Houzs's code): Receipts and payments — the money that came in, less the money that went out
// (owner, 28 Dec 2026) — as the page prints it. The backend (conts/money-in-out.ts) answers the whole period once: the rows in
// print order and each row's figure by department and month. A department, a month and the period are added up here, so they
// always agree with one another. The views are Profit and loss's own (profitAndLossData.ts), a department each.
import { PNL_VIEWS, type PnlView, type SideColumn } from "./profitAndLossData";
import type { MonthColumn, MonthlyCell, MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetTable, SheetValue } from "../vendor/scm/lib/report-sheet";

/* ── What the backend answers ──────────────────────────────────────────── */

export type MoneyPart = Exclude<PnlView, "overall">;
/** `depth` 1 is a group, its parent the heading a row is under. A heading has no figure of its own. */
export type MoneyRow = { id: string; parent: string | null; depth: number; kind: "category" | "row" | "unassigned"; label: string };
export type MoneyAccount = { code: string; name: string; openingSen: number; inSen: number; outSen: number; betweenSen: number; closingSen: number };
export type MoneyInOut = {
  from: string; to: string;
  /** The departments there are: a team only when the ledger has it. */
  parts: MoneyPart[];
  receipts: MoneyRow[]; payments: MoneyRow[];
  /** In sen, by department, month (YYYY-MM) and row; positive on its own side. */
  figures: Partial<Record<MoneyPart, Record<string, Record<string, number>>>>;
  /** The two groups of loans and related parties. */
  loans: { in: string; out: string };
  /** Every bank and cash account together, month by month: every month of the period, oldest first. */
  balances: Partial<Record<string, { openingSen: number; closingSen: number }>>;
  accounts: MoneyAccount[];
  cardSen: number;
};
export type MoneyEntry = {
  jeNo: string; entryDate: string; sourceType: string | null; sourceDocNo: string | null; reference: string | null;
  who: string | null; note: string | null; account: string; amountSen: number;
};

/* ── Adding up ─────────────────────────────────────────────────────────── */

const partsOf = (d: MoneyInOut, view: PnlView): readonly MoneyPart[] => (view === "overall" ? d.parts : [view]);

/** Each row's figure in some months for some departments, a heading's its rows' together; none where nothing was booked. */
function figuresOf(d: MoneyInOut, parts: readonly MoneyPart[], months: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, sen: number) => out.set(id, (out.get(id) ?? 0) + sen);
  for (const p of parts) for (const m of months) for (const [id, sen] of Object.entries(d.figures[p]?.[m] ?? {})) add(id, sen);
  /* A row prints after its heading, so from the last row up each one is whole before it is added to the one above it. */
  for (const r of [...d.receipts, ...d.payments].reverse()) {
    const sen = out.get(r.id);
    if (r.parent !== null && sen !== undefined) add(r.parent, sen);
  }
  return out;
}

export type MoneyTotals = { inSen: number; outSen: number; netSen: number; loansSen: number; withoutLoansSen: number };
function totalsFrom(d: MoneyInOut, figures: ReadonlyMap<string, number>): MoneyTotals {
  const side = (rows: readonly MoneyRow[]): number => rows.reduce((s, r) => (r.parent === null ? s + (figures.get(r.id) ?? 0) : s), 0);
  const inSen = side(d.receipts);
  const outSen = side(d.payments);
  const loansSen = (figures.get(d.loans.in) ?? 0) - (figures.get(d.loans.out) ?? 0);
  return { inSen, outSen, netSen: inSen - outSen, loansSen, withoutLoansSen: inSen - outSen - loansSen };
}
const allMonths = (d: MoneyInOut): string[] => Object.keys(d.balances);
/** The whole period's totals. */
export const totalsOf = (d: MoneyInOut, view: PnlView): MoneyTotals => totalsFrom(d, figuresOf(d, partsOf(d, view), allMonths(d)));
/** What the bank and cash accounts held together at the end of the period. */
export const closingOf = (d: MoneyInOut): number => d.balances[allMonths(d).at(-1) ?? ""]?.closingSen ?? 0;

/* ── The statement ─────────────────────────────────────────────────────── */

const cell = (amountSen: number): MonthlyCell => ({ amountSen, pct: null });

/** The statement's lines: receipts, payments, the one less the other, and what loans had to do with it; on Overall, the
    bank and cash accounts at the start and the end. A row the department has nothing on is left out; a month a row has
    nothing in is blank. */
export function moneyLines(d: MoneyInOut, view: PnlView, columns: readonly MonthColumn[]): MonthlyLine[] {
  const per = columns.map((c) => {
    const months = allMonths(d).filter((m) => c.cumulative || m === c.key);
    const figures = figuresOf(d, partsOf(d, view), months);
    return { key: c.key, months, figures, totals: totalsFrom(d, figures) };
  });
  type Column = (typeof per)[number];
  const line = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, sen: (c: Column) => number | undefined): MonthlyLine => ({
    id, label, kind, depth, cells: Object.fromEntries(per.flatMap((c) => { const n = sen(c); return n === undefined ? [] : [[c.key, cell(n)]]; })),
  });
  const rows = (list: readonly MoneyRow[]) => list.filter((r) => per.some((c) => c.figures.has(r.id))).map((r) => line(r.id, r.label, r.kind, r.depth, (c) => c.figures.get(r.id)));
  const loans = per.some((c) => c.figures.has(d.loans.in) || c.figures.has(d.loans.out));
  return [
    line("blk:in", "Receipts", "block", 0, () => undefined),
    ...rows(d.receipts),
    line("tot:in", "Total receipts", "total", 0, (c) => c.totals.inSen),
    line("blk:out", "Payments", "block", 0, () => undefined),
    ...rows(d.payments),
    line("tot:out", "Total payments", "total", 0, (c) => c.totals.outSen),
    line("net:all", "Receipts less payments", "net", 0, (c) => c.totals.netSen),
    ...(loans ? [
      line("net:loans", "Loans and related parties", "row", 1, (c) => c.totals.loansSen),
      line("net:rest", "Without loans and related parties", "row", 1, (c) => c.totals.withoutLoansSen),
    ] : []),
    ...(view === "overall" ? [
      line("bal:start", "Bank and cash at the start", "total", 0, (c) => d.balances[c.months[0] ?? ""]?.openingSen),
      line("bal:end", "Bank and cash at the end", "net", 0, (c) => d.balances[c.months.at(-1) ?? ""]?.closingSen),
    ] : []),
  ];
}

/** Whether a line's figure opens the entries behind it: the backend's own rows do, the page's totals do not. */
export const opensEntries = (l: MonthlyLine): boolean => /^(in|out):/.test(l.id);

/* ── The tables beside it ──────────────────────────────────────────────── */

const PART_COLUMNS: SideColumn[] = [
  { key: "in", label: "Receipts" }, { key: "out", label: "Payments" },
  { key: "net", label: "Receipts less payments", profit: true }, { key: "rest", label: "Without loans", profit: true },
];
/** Each department's totals for the period, then the company's. `view`: the page a department's name opens. */
export function partRows(d: MoneyInOut): { columns: SideColumn[]; rows: Array<MonthlyLine & { view?: PnlView }> } {
  const row = (view: PnlView, label: string, kind: MonthlyLine["kind"]): MonthlyLine => {
    const t = totalsOf(d, view);
    return { id: `part:${view}`, label, kind, depth: 0, cells: { in: cell(t.inSen), out: cell(t.outSen), net: cell(t.netSen), rest: cell(t.withoutLoansSen) } };
  };
  return {
    columns: PART_COLUMNS,
    rows: [
      ...PNL_VIEWS.flatMap((v) => (v.id !== "overall" && d.parts.includes(v.id) ? [{ ...row(v.id, v.label, "row"), view: v.id }] : [])),
      row("overall", "Overall", "net"),
    ],
  };
}

const ACCOUNT_COLUMNS: SideColumn[] = [
  { key: "opening", label: "At the start" }, { key: "in", label: "Received" }, { key: "out", label: "Paid" },
  { key: "between", label: "Between own accounts" }, { key: "closing", label: "At the end", profit: true },
];
/** Every bank and cash account that held or moved anything in the period, then all of them together. */
export function accountRows(d: MoneyInOut): { columns: SideColumn[]; rows: MonthlyLine[] } {
  const row = (id: string, label: string, kind: MonthlyLine["kind"], list: readonly MoneyAccount[]): MonthlyLine => {
    const sum = (key: "openingSen" | "inSen" | "outSen" | "betweenSen" | "closingSen") => cell(list.reduce((s, a) => s + a[key], 0));
    return { id, label, kind, depth: 0, cells: { opening: sum("openingSen"), in: sum("inSen"), out: sum("outSen"), between: sum("betweenSen"), closing: sum("closingSen") } };
  };
  return {
    columns: ACCOUNT_COLUMNS,
    rows: [...d.accounts.map((a) => row(`acc:${a.code}`, `${a.code} · ${a.name}`, "row", [a])), row("acc:all", "All accounts", "net", d.accounts)],
  };
}

/* ── Excel and PDF ─────────────────────────────────────────────────────── */

/** The statement as Excel and the PDF draw it: the page's own lines, columns and blanks. */
export const moneySheet = (columns: readonly MonthColumn[], shown: readonly MonthlyLine[]): SheetTable => ({
  columns: columns.map((c) => ({ label: c.label, kind: "amount" as const, edge: c.cumulative })),
  rows: shown.map((l) => ({ kind: l.kind, depth: l.depth, label: l.label, cells: l.kind === "block" ? [] : columns.map((c): SheetValue => l.cells[c.key]?.amountSen ?? "") })),
});
