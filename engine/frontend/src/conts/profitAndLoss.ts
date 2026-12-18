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
// Layout first (finance, 18 Dec 2026): the split of Rental by contract type (PS, LT, LM, R2R) from the unit reports
// comes later.
import type { Department } from "./department";
import type { SubDepartment } from "./subDepartmentQueries";
import { monthColumns, type FlatLine, type MonthColumn } from "../vendor/scm/lib/report-monthly";

export type PnlView = "overall" | "rental" | "cleaning" | "maintenance" | "renovation";
export type Team = "cleaning" | "maintenance";

export type PnlViewInfo = { id: PnlView; label: string; title: string; description: string };
export const PNL_VIEWS: readonly PnlViewInfo[] = [
  { id: "overall", label: "Overall", title: "Profit and loss · Overall (whole company)", description: "The Conts as a whole: every department, and the company's own lines that belong to none." },
  { id: "rental", label: "Rental", title: "Profit and loss · Airbnb › Rental", description: "The Rental department, less the Cleaning and Maintenance teams." },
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
