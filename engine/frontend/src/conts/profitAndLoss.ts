// Conts only (not part of Houzs's code): the Profit and loss by department (finance, 18 Dec 2026; the design approved on
// the P&L canvas). Five views, each the ledger's own P&L (/accounting/reports/pnl) for one part of the company:
//   · Overall     — the whole company;
//   · Airbnb      — three departments of their own:
//       Rental      — the Rental department less the Cleaning and Maintenance teams;
//       Cleaning    — the Cleaning team (a Rental sub-department named for cleaning);
//       Maintenance — the Maintenance team (a Rental sub-department named for maintenance);
//   · Renovation  — the Renovation department.
// Rental is worked out as Rental less the two teams so the three always add up to the Rental department: a line tagged
// to any other Rental sub-department, or to none, stays in Rental. Every figure is linear (amounts, subtotals, totals),
// so taking one P&L from another, line by line, is exact.
// Rental is also split by contract type (PS, LT, LM, R2R) from the Unit report: rentalSplitLines, at the end.
import type { Department } from "./department";
import type { SubDepartment } from "./subDepartmentQueries";
import { monthColumns, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";

export type PnlView = "overall" | "rental" | "cleaning" | "maintenance" | "renovation";
export type Team = "cleaning" | "maintenance";

export type PnlViewInfo = { id: PnlView; label: string; title: string; description: string };
export const PNL_VIEWS: readonly PnlViewInfo[] = [
  { id: "overall", label: "Overall", title: "Profit and loss · Overall (whole company)", description: "The Conts as a whole: every department, and the company's own lines that belong to none." },
  { id: "rental", label: "Rental", title: "Profit and loss · Airbnb › Rental", description: "Split by contract type: profit sharing, long term, listing management and rent to rent." },
  { id: "cleaning", label: "Cleaning", title: "Profit and loss · Airbnb › Cleaning", description: "The Cleaning team's lines in the ledger." },
  { id: "maintenance", label: "Maintenance", title: "Profit and loss · Airbnb › Maintenance", description: "The Maintenance team's lines in the ledger." },
  { id: "renovation", label: "Renovation", title: "Profit and loss · Renovation", description: "Renovation revenue, less fixtures, furniture and set-up costs." },
];

/** The view an address names; anything else is Overall. */
export const viewOf = (v: string | null | undefined): PnlView => PNL_VIEWS.find((x) => x.id === v)?.id ?? "overall";
export const viewInfo = (v: PnlView): PnlViewInfo => PNL_VIEWS.find((x) => x.id === v)!;

const TEAM_NAME: Record<Team, RegExp> = { cleaning: /\bclean/i, maintenance: /\bmainten/i };

/** A Rental team by its name (as the Cleaning P&L finds Cleaning, backend acc/cleaning-pnl.ts cleaningTeam): an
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
    case "rental": return { plus: { department: "rental" }, minus: [cleaning, maintenance].flatMap((t) => (t ? [{ subDepartment: t.id }] : [])) };
    case "cleaning": return cleaning ? { plus: { subDepartment: cleaning.id }, minus: [] } : { missing: "cleaning" };
    case "maintenance": return maintenance ? { plus: { subDepartment: maintenance.id }, minus: [] } : { missing: "maintenance" };
  }
}

export const queryString = (q: PnlQuery): string =>
  `${q.department ? `&department=${q.department}` : ""}${q.subDepartment ? `&subDepartment=${encodeURIComponent(q.subDepartment)}` : ""}`;

/** A P&L less others, line by line. Lines keep the first P&L's order; a line only the others have is left out (a
    team's lines are always within its department's). Every % is worked again on what is left: % of its income. */
export function lessLines(plus: FlatLine[], minus: FlatLine[][]): FlatLine[] {
  if (minus.length === 0) return plus;
  const take = new Map<string, number>();
  for (const lines of minus) for (const l of lines) take.set(l.id, (take.get(l.id) ?? 0) + l.amountSen);
  const left = plus.map((l) => ({ ...l, amountSen: l.amountSen - (take.get(l.id) ?? 0) }));
  const base = left.find((l) => l.id === "tot:tradingIncome")?.amountSen ?? 0;
  return left.map((l) => ({ ...l, pct: l.kind === "block" || base === 0 ? null : Math.round((l.amountSen / base) * 1000) / 10 }));
}

/* ── The period ─────────────────────────────────────────────────────────── */

export const SPANS = [1, 3, 6, 12] as const;
export type Span = (typeof SPANS)[number];
export const LEVELS = [1, 2, 3, 4, 5] as const;

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** YYYY-MM as the page writes it: Nov 2026. */
export const monthWords = (ym: string): string => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** The columns: one month alone; or the months together first, then each month, newest first. */
export function periodColumns(latest: string, span: Span): MonthColumn[] {
  const cols = monthColumns(latest, span, span > 1).map((c) => ({ ...c, label: monthWords(c.key) }));
  if (span === 1) return cols;
  const oldest = cols[cols.length - 1]!.key;
  const sameYear = oldest.slice(0, 4) === latest.slice(0, 4);
  cols[0] = { ...cols[0]!, label: `Total ${sameYear ? MONTH_NAMES[Number(oldest.slice(5, 7)) - 1] : monthWords(oldest)}–${monthWords(latest)}` };
  return cols;
}

/** The four figures on top, from the period's own column. Margin is gross profit over income; null with no income. */
export function tilesOf(lines: FlatLine[]): { grossProfitSen: number; incomeSen: number; costSen: number; marginPct: number | null } {
  const at = (id: string): number => lines.find((l) => l.id === id)?.amountSen ?? 0;
  const incomeSen = at("tot:tradingIncome");
  const grossProfitSen = at("net:gross");
  return { grossProfitSen, incomeSen, costSen: at("tot:costOfSales"), marginPct: incomeSen === 0 ? null : Math.round((grossProfitSen / incomeSen) * 1000) / 10 };
}

/* ── Rental by contract type (finance, 18 Dec 2026, the P&L design) ──────── */
// Rental's top half from the Unit report (engine/backend/src/conts/pnl-rental-split.ts), its lines below Gross profit
// from the ledger, in Total rental only. Finance's choices (18 Dec 2026): PS is the Unit report's Operator share (before
// the agent's cut); LT and R2R their Net Income, less the Owner payout as Rental (Cost); LM the ledger's 550-0060 Long
// Term Income; with 3, 6 or 12 months the columns show the period as one total.

/** The Unit report's totals for a month or a period, in sen (GET /accounting/reports/rental-split). */
export type RentalSplit = {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
};
export const LM_ACCOUNT = "550-0060";

export function addSplits(list: readonly RentalSplit[]): RentalSplit {
  const s: RentalSplit = { ps: { income: 0, units: 0 }, lt: { income: 0, cost: 0, units: 0 }, r2r: { income: 0, cost: 0, units: 0 } };
  for (const x of list) {
    s.ps.income += x.ps.income; s.ps.units += x.ps.units;
    s.lt.income += x.lt.income; s.lt.cost += x.lt.cost; s.lt.units += x.lt.units;
    s.r2r.income += x.r2r.income; s.r2r.cost += x.r2r.cost; s.r2r.units += x.r2r.units;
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

const pctOf = (sen: number, base: number): number | null => (base === 0 ? null : Math.round((sen / base) * 1000) / 10);
type Cell = { amountSen: number; pct: number | null };

/** The statement, as lines with a cell per column (ps, lt, lm, r2r, total). `ledger`: the Rental P&L's lines for the
    same period (Rental less its two teams). A line the split has no figure for (PS and LM have no Rental (Cost)) has no
    cell: the page prints a dash. */
export function rentalSplitLines(split: RentalSplit, ledger: readonly FlatLine[]): MonthlyLine[] {
  const lm = ledger.find((l) => l.code === LM_ACCOUNT)?.amountSen ?? 0;
  const income = { ps: split.ps.income, lt: split.lt.income, lm, r2r: split.r2r.income };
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
