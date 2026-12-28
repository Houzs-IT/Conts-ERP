import type { Department } from "./department";
import type { SubDepartment } from "./subDepartmentQueries";
import { monthColumns, monthsBack, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetTable, SheetValue } from "../vendor/scm/lib/report-sheet";

export type PnlView = "overall" | "rental" | "cleaning" | "maintenance" | "renovation" | "company";
export type Team = "cleaning" | "maintenance";

export type PnlViewInfo = { id: PnlView; label: string; title: string; description: string };
export const PNL_VIEWS: readonly PnlViewInfo[] = [
  { id: "overall", label: "Overall", title: "Profit and loss · Overall (whole company)", description: "The Conts as a whole: every department, and the company's own lines that belong to none." },
  { id: "rental", label: "Rental", title: "Profit and loss · Airbnb › Rental", description: "The Rental department's lines in the ledger, without the Cleaning and Maintenance teams'." },
  { id: "cleaning", label: "Cleaning", title: "Profit and loss · Airbnb › Cleaning", description: "The Cleaning team's lines in the ledger." },
  { id: "maintenance", label: "Maintenance", title: "Profit and loss · Airbnb › Maintenance", description: "The Maintenance team's lines in the ledger." },
  { id: "renovation", label: "Renovation", title: "Profit and loss · Renovation", description: "Renovation revenue, less fixtures, furniture and set-up costs." },
  { id: "company", label: "Company", title: "Profit and loss · Company", description: "What the company itself earns and spends, kept apart from the departments." },
];

export const viewOf = (v: string | null | undefined): PnlView => PNL_VIEWS.find((x) => x.id === v)?.id ?? "overall";
export const viewInfo = (v: PnlView): PnlViewInfo => PNL_VIEWS.find((x) => x.id === v)!;

const TEAM_NAME: Record<Team, RegExp> = { cleaning: /\bclean/i, maintenance: /\bmainten/i };

export const teamOf = (list: readonly SubDepartment[], team: Team): SubDepartment | null =>
  list.filter((s) => s.department === "rental" && !s.fixedKey && TEAM_NAME[team].test(s.name))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort)[0] ?? null;

export type PnlQuery = { department?: Department; subDepartment?: string };
export type ViewPlan = { plus: PnlQuery; minus: PnlQuery[] } | { missing: Team };

export function planFor(view: PnlView, list: readonly SubDepartment[]): ViewPlan {
  const cleaning = teamOf(list, "cleaning");
  const maintenance = teamOf(list, "maintenance");
  switch (view) {
    case "overall": return { plus: {}, minus: [] };
    case "renovation": return { plus: { department: "supply" }, minus: [] };
    case "company": return { plus: { department: "shared" }, minus: [] };
    case "rental": return { plus: { department: "rental" }, minus: [cleaning, maintenance].flatMap((t) => (t ? [{ subDepartment: t.id }] : [])) };
    case "cleaning": return cleaning ? { plus: { subDepartment: cleaning.id }, minus: [] } : { missing: "cleaning" };
    case "maintenance": return maintenance ? { plus: { subDepartment: maintenance.id }, minus: [] } : { missing: "maintenance" };
  }
}

export const queryString = (q: PnlQuery): string =>
  `${q.department ? `&department=${q.department}` : ""}${q.subDepartment ? `&subDepartment=${encodeURIComponent(q.subDepartment)}` : ""}`;

export const pctOf = (sen: number, base: number): number | null => (base <= 0 ? null : Math.round((sen / base) * 1000) / 10);
const withPcts = (lines: FlatLine[]): FlatLine[] => {
  const base = lines.find((l) => l.id === "tot:tradingIncome")?.amountSen ?? 0;
  return lines.map((l) => ({ ...l, pct: l.kind === "block" ? null : pctOf(l.amountSen, base) }));
};

export function lessLines(plus: FlatLine[], minus: FlatLine[][]): FlatLine[] {
  if (minus.length === 0) return withPcts(plus);
  const take = new Map<string, number>();
  for (const lines of minus) for (const l of lines) take.set(l.id, (take.get(l.id) ?? 0) + l.amountSen);
  const left: FlatLine[] = [];
  for (const l of [...plus].reverse()) {
    const amountSen = l.amountSen - (take.get(l.id) ?? 0);
    const holds = (left[left.length - 1]?.depth ?? 0) > l.depth;
    if (amountSen === 0 && take.has(l.id) && l.depth > 0 && !holds) continue;
    left.push({ ...l, amountSen });
  }
  return withPcts(left.reverse());
}

export const SPANS = [1, 3, 6, 12, "ytd"] as const;
export type Span = (typeof SPANS)[number];
export const spanLabel = (span: Span): string => (span === "ytd" ? "Year to date" : span === 1 ? "1 month" : `${span} months`);
export const spanMonths = (span: Span, latest: string, fyEndMonth: number): number =>
  (span === "ytd" ? ((Number(latest.slice(5, 7)) - fyEndMonth + 11) % 12) + 1 : span);
export const LEVELS = [1, 2, 3, 4, 5] as const;

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const monthWords = (ym: string): string => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** The columns: one month alone; or the months together first, then each month, newest first. `start`, the day the books
    start: no month before it (finance, 21 Dec 2026: the opening entry, last year's whole figures dated the day before, read
    as that month's own). */
export function periodColumns(latest: string, count: number, start: string | null = null): MonthColumn[] {
  const several = monthsBack(latest, count, start).length > 1;
  const cols = monthColumns(latest, count, several, start).map((c) => ({ ...c, label: monthWords(c.key) }));
  if (!several) return cols;
  const oldest = cols[cols.length - 1]!.key;
  const sameYear = oldest.slice(0, 4) === latest.slice(0, 4);
  cols[0] = { ...cols[0]!, label: `Total ${sameYear ? MONTH_NAMES[Number(oldest.slice(5, 7)) - 1] : monthWords(oldest)}–${monthWords(latest)}` };
  return cols;
}

export type Tiles = { profitSen: number; incomeSen: number; costSen: number; marginPct: number | null };
export function tilesOf(lines: FlatLine[]): Tiles {
  const at = (id: string): number => lines.find((l) => l.id === id)?.amountSen ?? 0;
  const incomeSen = at("tot:tradingIncome");
  const profitSen = at("net:gross");
  return { profitSen, incomeSen, costSen: at("tot:costOfSales"), marginPct: pctOf(profitSen, incomeSen) };
}

export function cellOf(l: MonthlyLine, key: string): { amountSen: number | null; text: "" | "–"; pct: number | null } {
  const cell = l.kind === "block" ? undefined : l.cells[key];
  if (!cell) return { amountSen: null, text: l.kind !== "block" && l.id.startsWith("split:") ? "–" : "", pct: null };
  return { amountSen: cell.amountSen, text: "", pct: l.kind === "net" ? cell.pct : null };
}

export const statementSheet = (columns: readonly MonthColumn[], shown: readonly MonthlyLine[]): SheetTable => ({
  columns: columns.flatMap((c) => [{ label: c.label, kind: "amount" as const }, { label: "%", kind: "pct" as const, beside: true, edge: c.cumulative }]),
  rows: shown.map((l) => ({
    kind: l.kind, depth: l.depth, label: l.label,
    cells: l.kind === "block" ? [] : columns.flatMap((c): SheetValue[] => {
      const { amountSen, text, pct } = cellOf(l, c.key);
      return [amountSen ?? text, pct ?? ""];
    }),
  })),
});

export const sideSheet = (title: string, columns: readonly SideColumn[], rows: readonly MonthlyLine[]): SheetTable => ({
  side: true,
  title,
  columns: columns.map((c) => ({ label: c.label, kind: "amount" as const })),
  rows: rows.map((l) => ({ kind: l.kind, depth: l.depth, label: l.label, cells: columns.map((c): SheetValue => l.cells[c.key]?.amountSen ?? "") })),
});

export type PnlPart = {
  department: string | null; subDepartmentId: string | null;
  totals: { tradingIncomeSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number; expensesSen: number; taxationSen: number; netProfitSen: number };
};

export type SideColumn = { key: string; label: string; profit?: boolean };
const PART_COLUMNS = [
  { key: "tradingIncomeSen", label: "Income", profit: false }, { key: "costOfSalesSen", label: "Cost of sales", profit: false },
  { key: "grossProfitSen", label: "Gross profit", profit: true }, { key: "otherIncomeSen", label: "Other income", profit: false },
  { key: "expensesSen", label: "Expenses", profit: false }, { key: "taxationSen", label: "Taxation", profit: false },
  { key: "netProfitSen", label: "Net profit", profit: true },
] as const;
type PartKey = (typeof PART_COLUMNS)[number]["key"];

export function departmentRows(parts: readonly PnlPart[], list: readonly SubDepartment[]): { columns: SideColumn[]; rows: Array<MonthlyLine & { view?: PnlView }> } {
  const teams = { cleaning: teamOf(list, "cleaning")?.id, maintenance: teamOf(list, "maintenance")?.id };
  const viewFor = (p: PnlPart): PnlView | null => {
    if (p.department === "supply") return "renovation";
    if (p.department === "shared") return "company";
    if (p.department !== "rental") return null;
    if (p.subDepartmentId && p.subDepartmentId === teams.cleaning) return "cleaning";
    return p.subDepartmentId && p.subDepartmentId === teams.maintenance ? "maintenance" : "rental";
  };
  const nothing = (): Record<PartKey, number> => Object.fromEntries(PART_COLUMNS.map((c) => [c.key, 0])) as Record<PartKey, number>;
  const sums = new Map<PnlView | null, Record<PartKey, number>>(PNL_VIEWS
    .filter((v) => v.id !== "overall" && (!(v.id in teams) || teams[v.id as Team]))
    .map((v) => [v.id, nothing()]));
  const all = nothing();
  for (const p of parts) {
    const view = viewFor(p);
    const own = sums.get(view) ?? nothing();
    for (const { key } of PART_COLUMNS) { own[key] += p.totals[key]; all[key] += p.totals[key]; }
    sums.set(view, own);
  }
  const columns = PART_COLUMNS.filter((c) => c.key !== "taxationSen" || [...sums.values()].some((own) => own.taxationSen !== 0));
  const row = (id: string, label: string, kind: MonthlyLine["kind"], own: Record<PartKey, number>): MonthlyLine =>
    ({ id, label, kind, depth: 0, cells: Object.fromEntries(columns.map((c) => [c.key, { amountSen: own[c.key], pct: null }])) });
  const none = sums.get(null);
  return {
    columns,
    rows: [
      ...PNL_VIEWS.flatMap((v) => { const own = sums.get(v.id); return own ? [{ ...row(`part:${v.id}`, v.label, "row", own), view: v.id }] : []; }),
      ...(none && PART_COLUMNS.some((c) => none[c.key] !== 0) ? [row("part:none", "No department", "row", none)] : []),
      row("part:all", "Overall", "net", all),
    ],
  };
}
