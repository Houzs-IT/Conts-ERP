// Conts only (not part of Houzs's code): the Profit and loss by department (finance, 18 Dec 2026; the design approved on
// the P&L canvas). Six views, each the ledger's own P&L (/accounting/reports/pnl) for one part of the company:
//   · Overall     — the whole company, with each part's totals above its statement (departmentRows);
//   · Airbnb      — three departments of their own:
//       Rental      — the Rental department less the Cleaning and Maintenance teams;
//       Cleaning    — the Cleaning team (a Rental sub-department named for cleaning);
//       Maintenance — the Maintenance team (a Rental sub-department named for maintenance);
//   · Renovation  — the Renovation department;
//   · Company     — what no department carries (finance, 21 Dec 2026: without it the others did not add up to Overall).
// Rental is worked out as Rental less the two teams so the three always add up to the Rental department: a line tagged
// to any other Rental sub-department, or to none, stays in Rental. Every figure is linear (amounts, subtotals, totals),
// so taking one P&L from another, line by line, is exact.
// Rental, Cleaning, Maintenance and Renovation have figures from their records too: pnlRecords.ts, with the switch between
// the records and the ledger. Rental's, by contract type (PS, LT, LM, R2R) from either side, are pnlRental.ts; Renovation's,
// from the orders signed, are pnlReno.ts.
import type { Department } from "./department";
import type { SubDepartment } from "./subDepartmentQueries";
import { monthColumns, monthlyLinesAtLevel, monthsBack, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetTable, SheetValue } from "../vendor/scm/lib/report-sheet";

export type PnlView = "overall" | "rental" | "cleaning" | "maintenance" | "renovation" | "company";
export type Team = "cleaning" | "maintenance";

/** `description`: the ledger's figures; Rental, Cleaning, Maintenance and Renovation have the records' too (pnlRecords.ts). */
export type PnlViewInfo = { id: PnlView; label: string; title: string; description: string };
export const PNL_VIEWS: readonly PnlViewInfo[] = [
  { id: "overall", label: "Overall", title: "Profit and loss · Overall (whole company)", description: "The Conts as a whole: every department, and the company's own lines that belong to none." },
  { id: "rental", label: "Rental", title: "Profit and loss · Airbnb › Rental", description: "The Rental department's lines in the ledger, without the Cleaning and Maintenance teams'." },
  { id: "cleaning", label: "Cleaning", title: "Profit and loss · Airbnb › Cleaning", description: "The Cleaning team's lines in the ledger." },
  { id: "maintenance", label: "Maintenance", title: "Profit and loss · Airbnb › Maintenance", description: "The Maintenance team's lines in the ledger." },
  { id: "renovation", label: "Renovation", title: "Profit and loss · Renovation", description: "What was invoiced in the period, less the costs and expenses booked in it." },
  { id: "company", label: "Company", title: "Profit and loss · Company", description: "What the company itself earns and spends, kept apart from the departments." },
];

/** The view an address names; anything else is Overall. */
export const viewOf = (v: string | null | undefined): PnlView => PNL_VIEWS.find((x) => x.id === v)?.id ?? "overall";
export const viewInfo = (v: PnlView): PnlViewInfo => PNL_VIEWS.find((x) => x.id === v)!;
/** Its place in the company, as a title writes it: "Overall (whole company)", "Airbnb › Rental". */
export const viewName = (v: PnlView): string => viewInfo(v).title.replace(/^Profit and loss · /, "");

const TEAM_NAME: Record<Team, RegExp> = { cleaning: /\bclean/i, maintenance: /\bmainten/i };

/** A Rental team by its name (as the backend finds Cleaning, conts/sub-departments.ts cleaningTeam): an
    active one before a retired one, then the list's order. */
export const teamOf = (list: readonly SubDepartment[], team: Team): SubDepartment | null =>
  list.filter((s) => s.department === "rental" && !s.fixedKey && TEAM_NAME[team].test(s.name))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort)[0] ?? null;

/** One request to the ledger's P&L. */
export type PnlQuery = { department?: Department; subDepartment?: string };
/** What a view reads: one P&L, less others. `missing`: the team the view is for is not in the ledger. */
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

/** A share of income in %, one decimal; none when there is no income to be a share of, or it is below zero. */
export const pctOf = (sen: number, base: number): number | null => (base <= 0 ? null : Math.round((sen / base) * 1000) / 10);
/** Every line's % of the P&L's income. */
export const withPcts = (lines: FlatLine[]): FlatLine[] => {
  const base = lines.find((l) => l.id === "tot:tradingIncome")?.amountSen ?? 0;
  return lines.map((l) => ({ ...l, pct: l.kind === "block" ? null : pctOf(l.amountSen, base) }));
};

/** A P&L less others, line by line. Lines keep the first P&L's order; a line only the others have is left out (a
    team's lines are always within its department's). An account that was all the others' goes, and a category left with
    nothing under it (finance, 21 Dec 2026: Rental showed the Cleaning team's accounts at 0.00). Every % is worked on what
    is left: % of its income. */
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

/* ── A statement made of some of a P&L's lines ─────────────────────────────── */

/** The ledger's lines in these blocks, headings and accounts, without the blocks' own titles and totals. */
export const inBlocks = (ledger: readonly FlatLine[], blocks: readonly string[]): FlatLine[] => blocks.flatMap((b) => {
  const [from, to] = [`blk:${b}`, `tot:${b}`].map((id) => ledger.findIndex((l) => l.id === id));
  /* A heading's id is its own in one block alone. */
  return from! < 0 || to! < 0 ? [] : ledger.slice(from! + 1, to).map((l) => ({ ...l, id: `${b}:${l.kind}:${l.id}` }));
});
export const sumRows = (lines: readonly FlatLine[], codes?: ReadonlySet<string>): number =>
  lines.reduce((n, l) => (l.kind === "row" && (!codes || codes.has(l.code ?? "")) ? n + l.amountSen : n), 0);

/** Headings and accounts with other amounts: an account `amountOf` has none for goes, and so does a heading left with
    nothing under it; a heading is the sum of what is under it. */
export function recut(lines: readonly FlatLine[], amountOf: (account: FlatLine) => number | null): FlatLine[] {
  const out: FlatLine[] = [];
  /* Backwards, so a heading is met after what is under it: under[d] is the sum of the lines at depth d since the last heading above them. */
  const under: number[] = [];
  for (const l of [...lines].reverse()) {
    const holds = (out[out.length - 1]?.depth ?? 0) > l.depth;
    const amountSen = l.kind === "row" ? amountOf(l) : holds ? under[l.depth + 1] ?? 0 : null;
    if (l.kind !== "row") under[l.depth + 1] = 0;
    if (amountSen === null) continue;
    out.push({ ...l, amountSen });
    under[l.depth] = (under[l.depth] ?? 0) + amountSen;
  }
  return out.reverse();
}

/* ── The period ─────────────────────────────────────────────────────────── */

/** How many months the page shows, the chosen one and those before it; "ytd": from the fiscal year's first month (finance,
    21 Dec 2026). */
export const SPANS = [1, 3, 6, 12, "ytd"] as const;
export type Span = (typeof SPANS)[number];
export const spanLabel = (span: Span): string => (span === "ytd" ? "Year to date" : span === 1 ? "1 month" : `${span} months`);
/** The months a span asks for up to `latest`, when the fiscal year ends in month `fyEndMonth`. */
export const spanMonths = (span: Span, latest: string, fyEndMonth: number): number =>
  (span === "ytd" ? ((Number(latest.slice(5, 7)) - fyEndMonth + 11) % 12) + 1 : span);
export const LEVELS = [1, 2, 3, 4, 5] as const;

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** YYYY-MM as the page writes it: Nov 2026. */
export const monthWords = (ym: string): string => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** A column's own months, without the Total of the months together: "Nov 2026", "Sep–Nov 2026". */
export const periodWords = (column: Pick<MonthColumn, "label">): string => column.label.replace(/^Total /, "");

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

/** The four figures on top. Margin is the profit over income; null with no income, or income below zero. */
export type Tiles = { profitSen: number; incomeSen: number; costSen: number; marginPct: number | null };
/** A department's, from the period's own column: gross profit, income and cost of sales. */
export function tilesOf(lines: FlatLine[]): Tiles {
  const at = (id: string): number => lines.find((l) => l.id === id)?.amountSen ?? 0;
  const incomeSen = at("tot:tradingIncome");
  const profitSen = at("net:gross");
  return { profitSen, incomeSen, costSen: at("tot:costOfSales"), marginPct: pctOf(profitSen, incomeSen) };
}

/* ── What a cell shows, on the page and in Excel and PDF alike ──────────── */

/* The profits as the design writes them (the ledger prints them in capitals). */
const NET_LABEL: Record<string, string> = { "net:gross": "Gross profit", "net:pbt": "Profit before tax", "net:net": "Net profit" };
/** The lines a level shows. */
export const linesAtLevel = (lines: MonthlyLine[], level: number): MonthlyLine[] =>
  monthlyLinesAtLevel(lines, level).map((l) => (NET_LABEL[l.id] ? { ...l, label: NET_LABEL[l.id]! } : l));

/** What the page says of the %s. */
export const PCT_NOTE = "Each % is of its own column's income.";

/** A line's figure in a column, with its % of the column's income (owner, 30 Dec 2026: every line has its own). `text` stands
    for a missing one: a dash where a contract type or a brand can have no figure on a line of the records (pnlRental.ts,
    pnlReno.ts), else nothing. */
export function cellOf(l: MonthlyLine, key: string): { amountSen: number | null; text: "" | "–"; pct: number | null } {
  const cell = l.kind === "block" ? undefined : l.cells[key];
  if (!cell) return { amountSen: null, text: l.kind !== "block" && /^(split|perf):/.test(l.id) ? "–" : "", pct: null };
  return { ...cell, text: "" };
}

/** The statement as Excel and the PDF draw it: the page's own lines, columns, dashes and blanks. */
export const statementSheet = (columns: ReadonlyArray<MonthColumn & { headerGroup?: string }>, shown: readonly MonthlyLine[]): SheetTable => ({
  columns: columns.flatMap(({ label, cumulative, headerGroup }) => [
    { label, kind: "amount" as const, headerGroup }, { label: "%", kind: "pct" as const, beside: true, edge: cumulative, headerGroup },
  ]),
  rows: shown.map((l) => ({
    kind: l.kind, depth: l.depth, label: l.label,
    cells: l.kind === "block" ? [] : columns.flatMap((c): SheetValue[] => {
      const { amountSen, text, pct } = cellOf(l, c.key);
      return [amountSen ?? text, pct ?? ""];
    }),
  })),
});

/** A small table beside the statement (By department, Compared with the ledger): amounts alone. */
export const sideSheet = (title: string, columns: readonly SideColumn[], rows: readonly MonthlyLine[]): SheetTable => ({
  side: true,
  title,
  columns: columns.map((c) => ({ label: c.label, kind: "amount" as const })),
  rows: rows.map((l) => ({ kind: l.kind, depth: l.depth, label: l.label, cells: columns.map((c): SheetValue => l.cells[c.key]?.amountSen ?? "") })),
});

/* ── Overall, by department (finance, 21 Dec 2026) ─────────────────────────── */

/** One department and sub-department's totals, as the whole company's P&L answers them (accounting-reports.ts). */
export type PnlPart = {
  department: string | null; subDepartmentId: string | null;
  totals: { tradingIncomeSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number; expensesSen: number; taxationSen: number; netProfitSen: number };
};

/** A column of a small table; `profit`: a loss in it shows in red (as the statement's profit lines do). */
export type SideColumn = { key: string; label: string; profit?: boolean };
const PART_COLUMNS = [
  { key: "tradingIncomeSen", label: "Income", profit: false }, { key: "costOfSalesSen", label: "Cost of sales", profit: false },
  { key: "grossProfitSen", label: "Gross profit", profit: true }, { key: "otherIncomeSen", label: "Other income", profit: false },
  { key: "expensesSen", label: "Expenses", profit: false }, { key: "taxationSen", label: "Taxation", profit: false },
  { key: "netProfitSen", label: "Net profit", profit: true },
] as const;
type PartKey = (typeof PART_COLUMNS)[number]["key"];

/** Overall's parts: each department page's own share of the ledger, then lines tagged to none, then their sum. A team is
    told apart as the pages tell it (teamOf), so a row is its page's statement; Rental's is the ledger's own, before the
    Unit report. Taxation has a column only when there is some. */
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
  /* A department page there is always has its row, 0.00 when nothing was booked; Overall is their sum, not one of them. */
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
