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
// Rental is also split by contract type (PS, LT, LM, R2R) from the Unit report: rentalSplitLines, at the end; so its
// profit is not the ledger's, and ledgerComparison says by what. Cleaning and Maintenance have figures from their records
// too: pnlRecords.ts, with the switch between the records and the ledger.
import type { Department } from "./department";
import type { SubDepartment } from "./subDepartmentQueries";
import { monthColumns, monthsBack, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetTable, SheetValue } from "../vendor/scm/lib/report-sheet";

export type PnlView = "overall" | "rental" | "cleaning" | "maintenance" | "renovation" | "company";
export type Team = "cleaning" | "maintenance";

/** `description`: the ledger's figures; Rental, Cleaning and Maintenance have the records' too (pnlRecords.ts). */
export type PnlViewInfo = { id: PnlView; label: string; title: string; description: string };
export const PNL_VIEWS: readonly PnlViewInfo[] = [
  { id: "overall", label: "Overall", title: "Profit and loss · Overall (whole company)", description: "The Conts as a whole: every department, and the company's own lines that belong to none." },
  { id: "rental", label: "Rental", title: "Profit and loss · Airbnb › Rental", description: "The Rental department's lines in the ledger, without the Cleaning and Maintenance teams'." },
  { id: "cleaning", label: "Cleaning", title: "Profit and loss · Airbnb › Cleaning", description: "The Cleaning team's lines in the ledger." },
  { id: "maintenance", label: "Maintenance", title: "Profit and loss · Airbnb › Maintenance", description: "The Maintenance team's lines in the ledger." },
  { id: "renovation", label: "Renovation", title: "Profit and loss · Renovation", description: "Renovation revenue, less fixtures, furniture and set-up costs." },
  { id: "company", label: "Company", title: "Profit and loss · Company", description: "What the company itself earns and spends, kept apart from the departments." },
];

/** The view an address names; anything else is Overall. */
export const viewOf = (v: string | null | undefined): PnlView => PNL_VIEWS.find((x) => x.id === v)?.id ?? "overall";
export const viewInfo = (v: PnlView): PnlViewInfo => PNL_VIEWS.find((x) => x.id === v)!;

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
const pctOf = (sen: number, base: number): number | null => (base <= 0 ? null : Math.round((sen / base) * 1000) / 10);
/** Every line's % of the P&L's income. */
const withPcts = (lines: FlatLine[]): FlatLine[] => {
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

/** The four figures on top, from the period's own column. Margin is gross profit over income; null with no income, or
    income below zero. */
export function tilesOf(lines: FlatLine[]): { grossProfitSen: number; incomeSen: number; costSen: number; marginPct: number | null } {
  const at = (id: string): number => lines.find((l) => l.id === id)?.amountSen ?? 0;
  const incomeSen = at("tot:tradingIncome");
  const grossProfitSen = at("net:gross");
  return { grossProfitSen, incomeSen, costSen: at("tot:costOfSales"), marginPct: pctOf(grossProfitSen, incomeSen) };
}

/* ── What a cell shows, on the page and in Excel and PDF alike ──────────── */

/** A line's figure in a column. `text` stands for a missing one: a dash where a contract type has no figure on the
    split's own line (PS and LM have no Rental (Cost)), else nothing. Only the profits carry their % (the design). */
export function cellOf(l: MonthlyLine, key: string): { amountSen: number | null; text: "" | "–"; pct: number | null } {
  const cell = l.kind === "block" ? undefined : l.cells[key];
  if (!cell) return { amountSen: null, text: l.kind !== "block" && l.id.startsWith("split:") ? "–" : "", pct: null };
  return { amountSen: cell.amountSen, text: "", pct: l.kind === "net" ? cell.pct : null };
}

/** The statement as Excel and the PDF draw it: the page's own lines, columns, dashes and blanks. */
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

/* ── Rental by contract type (finance, 18 Dec 2026, the P&L design) ──────── */
// Rental's top half from the Unit report (engine/backend/src/conts/pnl-rental-split.ts), its lines below Gross profit
// from the ledger, in Total rental only. Finance's choices (18 Dec 2026): PS is the Unit report's Operator share (before
// the agent's cut); LT and R2R their Net Income, less the Owner payout as Rental (Cost); LM the ledger's 550-0060 Long
// Term Income; with several months the columns show the period as one total.
// Finance books every tenant's rent on 550-0060, an LT or R2R unit's too, so LM is what is left of it once theirs is out
// (finance, 21 Dec 2026: an R2R unit's rent counted twice, in R2R from its contract and in LM from the ledger). Rent only
// the ledger has joins its unit's own column; rent the Unit report has (an R2R unit's from its contract, an LT unit's as
// the ledger received it: chew, 22 Dec 2026) is not added again.

/** The Unit report's totals for a month or a period, in sen (GET /accounting/reports/rental-split). `cleaning`: the
    cleaning charged to these units, off their income already. `rent`: LT and R2R units' part of 550-0060; `counted`, the
    part the Unit report already has. */
export type RentalSplit = {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
  cleaning: number;
  rent: { lt: number; r2r: number; counted: number };
};
export const LM_ACCOUNT = "550-0060";

export function addSplits(list: readonly RentalSplit[]): RentalSplit {
  const s: RentalSplit = {
    ps: { income: 0, units: 0 }, lt: { income: 0, cost: 0, units: 0 }, r2r: { income: 0, cost: 0, units: 0 },
    cleaning: 0, rent: { lt: 0, r2r: 0, counted: 0 },
  };
  for (const x of list) {
    s.ps.income += x.ps.income; s.ps.units += x.ps.units;
    s.lt.income += x.lt.income; s.lt.cost += x.lt.cost; s.lt.units += x.lt.units;
    s.r2r.income += x.r2r.income; s.r2r.cost += x.r2r.cost; s.r2r.units += x.r2r.units;
    s.cleaning += x.cleaning;
    s.rent.lt += x.rent.lt; s.rent.r2r += x.rent.r2r; s.rent.counted += x.rent.counted;
  }
  return s;
}

/** The five columns. `cumulative` marks Total rental, banded as the months-together column is. */
export const splitColumns = (periodName: string): Array<MonthColumn & { sub: string }> => [
  { key: "ps", label: "PS", sub: "Profit sharing · Pkg A, B, D", from: "", to: "", cumulative: false },
  { key: "lt", label: "LT", sub: "Long term · Pkg C", from: "", to: "", cumulative: false },
  { key: "lm", label: "LM", sub: "Listing management", from: "", to: "", cumulative: false },
  { key: "r2r", label: "R2R", sub: "Rent to rent", from: "", to: "", cumulative: false },
  { key: "total", label: "Total rental", sub: periodName, from: "", to: "", cumulative: true },
];

type Cell = { amountSen: number; pct: number | null };

/** The statement, as lines with a cell per column (ps, lt, lm, r2r, total). `ledger`: the Rental P&L's lines for the
    same period (Rental less its two teams). A line the split has no figure for (PS and LM have no Rental (Cost)) has no
    cell: the page prints a dash. */
export function rentalSplitLines(split: RentalSplit, ledger: readonly FlatLine[]): MonthlyLine[] {
  const { rent } = split;
  const lm = (ledger.find((l) => l.code === LM_ACCOUNT)?.amountSen ?? 0) - rent.lt - rent.r2r - rent.counted;
  const income = { ps: split.ps.income, lt: split.lt.income + rent.lt, lm, r2r: split.r2r.income + rent.r2r };
  const cost = { lt: split.lt.cost, r2r: split.r2r.cost };
  const incomeTotal = income.ps + income.lt + income.lm + income.r2r;
  const costTotal = cost.lt + cost.r2r;
  const gross = { ps: income.ps, lt: income.lt - cost.lt, lm: income.lm, r2r: income.r2r - cost.r2r, total: incomeTotal - costTotal };
  const plain = (v: Record<string, number>): Partial<Record<string, Cell>> =>
    Object.fromEntries(Object.entries(v).map(([k, n]) => [k, { amountSen: n, pct: null }]));

  const top: MonthlyLine[] = [
    { id: "split:blk:income", label: "Income", kind: "block", depth: 0, cells: {} },
    { id: "split:income", label: "Unit Managing Income", kind: "row", depth: 1, cells: plain({ ...income, total: incomeTotal }) },
    { id: "split:blk:cost", label: "Cost of Goods Sold", kind: "block", depth: 0, cells: {} },
    { id: "split:cost", label: "Rental (Cost)", kind: "row", depth: 1, cells: plain({ ...cost, total: costTotal }) },
    {
      id: "net:gross", label: "Gross profit", kind: "net", depth: 0,
      cells: Object.fromEntries(Object.entries(gross).map(([k, n]) => [k, { amountSen: n, pct: pctOf(n, k === "total" ? incomeTotal : income[k as keyof typeof income]) }])),
    },
  ];
  /* Below Gross profit: the ledger's own lines, in Total rental. A profit line after it moves by what the split's
     gross profit differs from the ledger's, so Net profit = the split's Gross profit + the lines below it. */
  const at = ledger.findIndex((l) => l.id === "net:gross");
  const shift = gross.total - (at >= 0 ? ledger[at]!.amountSen : 0);
  const below: MonthlyLine[] = (at >= 0 ? ledger.slice(at + 1) : []).map((l) => {
    const amountSen = l.kind === "net" ? l.amountSen + shift : l.amountSen;
    const { amountSen: _a, pct: _p, ...rest } = l;
    return { ...rest, cells: l.kind === "block" ? {} : { total: { amountSen, pct: l.kind === "net" ? pctOf(amountSen, incomeTotal) : null } } };
  });
  return [...top, ...below];
}

/** The four figures on top for the split. */
export const splitTilesOf = (lines: readonly MonthlyLine[]) => {
  const at = (id: string) => lines.find((l) => l.id === id)?.cells.total?.amountSen ?? 0;
  const incomeSen = at("split:income");
  const grossProfitSen = at("net:gross");
  return { grossProfitSen, incomeSen, costSen: at("split:cost"), marginPct: pctOf(grossProfitSen, incomeSen) };
};

/* ── Rental, compared with the ledger (finance, 21 Dec 2026) ───────────────── */

/** The costs of sales the Unit report has a figure for, by ledger account: the utilities, the cleaning, the maintenance
    owners pay back, and the owners' rent and share. Any other cost of sales is in the ledger alone. */
const UNIT_REPORT_COSTS = new Set(["650-0010", "650-0020", "650-0030", "650-0130", "650-0040", "650-0120", "651-0000", "652-0000"]);

export const COMPARISON_COLUMN: SideColumn = { key: "total", label: "Total rental" };

/** From this page's net profit to Rental's in the ledger (its line on Overall): each line is what it adds, a minus in
    brackets. `ledger`: the Rental P&L's lines for the period; `page`: what rentalSplitLines made of them. */
export function ledgerComparison(split: RentalSplit, page: readonly MonthlyLine[], ledger: readonly FlatLine[]): MonthlyLine[] {
  const pageNet = page.find((l) => l.id === "net:net")?.cells.total?.amountSen ?? 0;
  const ledgerNet = ledger.find((l) => l.id === "net:net")?.amountSen ?? 0;
  const at = (id: string) => ledger.findIndex((l) => l.id === id);
  /* The accounts themselves: a category has its heading's code, and its amount is theirs over again. */
  const leftOut = ledger.slice(at("blk:costOfSales") + 1, Math.max(0, at("tot:costOfSales")))
    .filter((l) => l.kind === "row" && l.code && !UNIT_REPORT_COSTS.has(l.code) && l.amountSen !== 0);
  const leftOutSen = leftOut.reduce((n, l) => n + l.amountSen, 0);
  const line = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, amountSen: number): MonthlyLine => ({ id, label, kind, depth, cells: { total: { amountSen, pct: null } } });
  return [
    line("cmp:page", "Net profit on this page", "net", 0, pageNet),
    line("cmp:left", "Costs booked in Rental that this page leaves out", leftOut.length > 0 ? "category" : "row", 1, 0 - leftOutSen),
    ...leftOut.map((l) => line(`cmp:${l.id}`, l.label, "row", 2, 0 - l.amountSen)),
    line("cmp:cleaning", "Cleaning charged to the units: the cleaners' pay is on the Cleaning page", "row", 1, split.cleaning),
    line("cmp:other", "Booked differently from the Unit report, or not booked yet", "row", 1, ledgerNet - pageNet + leftOutSen - split.cleaning),
    line("cmp:ledger", "Rental's net profit in the ledger, as on Overall", "net", 0, ledgerNet),
  ];
}
