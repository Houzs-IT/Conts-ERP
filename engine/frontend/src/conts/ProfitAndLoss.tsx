// Conts only (not part of Houzs's code): Profit and loss by department — /scm/pnl?view=overall|rental|cleaning|
// maintenance|renovation (finance, 18 Dec 2026; the design approved on the P&L canvas). Property OS lists the five views
// under Finance › Reports › Profit and loss; the view is chosen there, not on the page. What each view reads, and why
// Rental is worked out as Rental less its two teams: profitAndLoss.ts.
//
// The page: a month (‹ month year ›), how many months back (1, 3, 6, 12), the level (L1–L5) and Excel / PDF; four
// figures for the period (gross profit, income, cost of sales, gross margin); then the statement, one column for one
// month, or the months together first and then each month, newest first. Each column is the ledger's own P&L for its
// period, so it never argues with the General Ledger. A figure is the positive amount it is; only a line whose credits
// beat its debits prints in parentheses (fmtSenPlain, as every Finance report).
import { useMemo, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { Button } from "@2990s/design-system";
import { PageHeader } from "../components/Layout";
import { StatCard } from "../components/StatCard";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain } from "../vendor/shared/format";
import { mergeColumns, monthlyLinesAtLevel, pnlLines, type FlatLine, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { monthlyTable, type ReportSheet } from "../vendor/scm/lib/report-sheet";
import { downloadReportXlsx } from "../vendor/scm/lib/report-sheet-xlsx";
import { generateReportPdf } from "../vendor/scm/lib/report-sheet-pdf";
import { useSubDepartments } from "./subDepartmentQueries";
import {
  LEVELS, MONTH_NAMES, SPANS, lessLines, monthWords, periodColumns, planFor, queryString, tilesOf, viewInfo, viewOf,
  type PnlQuery, type Span,
} from "./profitAndLoss";

type PnlResponse = Parameters<typeof pnlLines>[0];

const MUTED = "var(--fg-muted)";
/** This month in Malaysia, YYYY-MM. */
const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
const shift = (ym: string, by: number): string => {
  const n = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
/** The first month the page offers: January of last year. */
const FIRST_YEAR = Number(thisMonth().slice(0, 4)) - 1;

const pill = (on: boolean): CSSProperties => ({
  padding: "4px 10px", border: "1px solid var(--line)", borderRadius: 8, cursor: "pointer", font: "inherit", fontSize: "var(--fs-13)",
  background: on ? "var(--fg)" : "transparent", color: on ? "var(--bg)" : "inherit", fontWeight: on ? 600 : 400,
});
const arrow: CSSProperties = { padding: "4px 10px", border: "1px solid var(--line)", borderRadius: 8, background: "transparent", cursor: "pointer" };
const th: CSSProperties = { padding: "8px 12px", fontSize: "var(--fs-12)", fontWeight: 600, color: MUTED, borderBottom: "1px solid var(--line)", textAlign: "right", whiteSpace: "nowrap" };
const td: CSSProperties = { padding: "7px 12px", borderBottom: "1px solid var(--line)", fontVariantNumeric: "tabular-nums", textAlign: "right", whiteSpace: "nowrap" };

/** How a line is dressed: headings and totals bold, the two profits shaded, accounts indented by depth. */
const rowStyle = (l: MonthlyLine): CSSProperties => {
  if (l.kind === "net") return { fontWeight: 700, background: "var(--surface-2, rgba(0,0,0,0.05))" };
  if (l.kind === "total") return { fontWeight: 600, background: "var(--surface-1, rgba(0,0,0,0.025))" };
  if (l.kind === "block") return { fontWeight: 700 };
  if (l.kind === "category") return { fontWeight: 600 };
  return {};
};

export function ProfitAndLoss() {
  const [params] = useSearchParams();
  const view = viewOf(params.get("view"));
  const info = viewInfo(view);
  const latestOpen = thisMonth();
  const [latest, setLatest] = useState(shift(latestOpen, -1));
  const [span, setSpan] = useState<Span>(1);
  const [level, setLevel] = useState<number>(5);
  const setMonth = (ym: string) => setLatest(ym > latestOpen ? latestOpen : ym < `${FIRST_YEAR}-01` ? `${FIRST_YEAR}-01` : ym);

  const subs = useSubDepartments();
  const plan = subs.data ? planFor(view, subs.data.subDepartments) : null;
  const columns = useMemo(() => periodColumns(latest, span), [latest, span]);
  const reads: PnlQuery[] = plan && !("missing" in plan) ? [plan.plus, ...plan.minus] : [];

  /* One request per column and per P&L the view reads: the view's own, then each it is less. */
  const results = useQueries({
    queries: columns.flatMap((col) => reads.map((q) => ({
      queryKey: ["conts-pnl", col.from, col.to, q.department ?? "", q.subDepartment ?? ""],
      queryFn: () => authedFetch<PnlResponse>(`/accounting/reports/pnl?from=${col.from}&to=${col.to}${queryString(q)}`),
      staleTime: 30_000,
    }))),
  });
  const loading = subs.isLoading || results.some((r) => r.isLoading);
  const failed = subs.isError || results.some((r) => r.isError);
  const perColumn: Array<{ key: string; lines: FlatLine[] }> = columns.flatMap((col, i) => {
    const got = reads.map((_, j) => results[i * reads.length + j]?.data);
    if (got.length === 0 || got.some((d) => !d)) return [];
    const [own, ...less] = (got as PnlResponse[]).map(pnlLines);
    return [{ key: col.key, lines: lessLines(own!, less) }];
  });
  const lines = mergeColumns(perColumn);
  const shown = monthlyLinesAtLevel(lines, level);
  const period = perColumn.find((c) => c.key === columns[0]!.key);
  const tiles = period ? tilesOf(period.lines) : null;
  const periodName = columns[0]!.label.replace(/^Total /, "");

  const fileBase = `pnl-${view}-${columns[columns.length - 1]!.key}-to-${latest}`;
  const sheet = (): ReportSheet => ({
    title: info.title,
    subtitle: `${periodName} · level ${level}`,
    meta: [{ label: "Period", value: periodName }, { label: "Department", value: info.label }],
    tables: [monthlyTable(columns, shown, false)],
    fmt: fmtSenPlain,
  });
  const retry = () => { void subs.refetch(); results.forEach((r) => { if (r.isError) void r.refetch(); }); };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1280 }}>
      <PageHeader eyebrow="Finance" title={info.title} description={info.description} />

      <div role="toolbar" aria-label="Period and level" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" style={arrow} aria-label="Previous month" disabled={latest <= `${FIRST_YEAR}-01`} onClick={() => setMonth(shift(latest, -1))}>‹</button>
        <select aria-label="Month" value={Number(latest.slice(5, 7))} onChange={(e) => setMonth(`${latest.slice(0, 4)}-${e.target.value.padStart(2, "0")}`)}>
          {MONTH_NAMES.map((m, i) => (
            <option key={m} value={i + 1} disabled={`${latest.slice(0, 4)}-${String(i + 1).padStart(2, "0")}` > latestOpen}>{m}</option>
          ))}
        </select>
        <select aria-label="Year" value={latest.slice(0, 4)} onChange={(e) => setMonth(`${e.target.value}-${latest.slice(5, 7)}`)}>
          {Array.from({ length: Number(latestOpen.slice(0, 4)) - FIRST_YEAR + 1 }, (_, i) => String(FIRST_YEAR + i)).map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button type="button" style={arrow} aria-label="Next month" disabled={latest >= latestOpen} onClick={() => setMonth(shift(latest, 1))}>›</button>
        <span style={{ width: 8 }} />
        <div role="group" aria-label="Months shown" style={{ display: "flex", gap: 4 }}>
          {SPANS.map((n) => <button key={n} type="button" style={pill(n === span)} aria-pressed={n === span} onClick={() => setSpan(n)}>{n === 1 ? "1 month" : `${n} months`}</button>)}
        </div>
        <span style={{ width: 8 }} />
        <div role="group" aria-label="Level" style={{ display: "flex", gap: 4 }}>
          {LEVELS.map((n) => <button key={n} type="button" style={pill(n === level)} aria-pressed={n === level} onClick={() => setLevel(n)}>L{n}</button>)}
        </div>
        <span style={{ flex: 1 }} />
        <Button variant="ghost" size="sm" disabled={shown.length === 0} onClick={() => void downloadReportXlsx(sheet(), `${fileBase}.xlsx`)}>
          <Download size={16} strokeWidth={1.75} /> Excel
        </Button>
        <Button variant="ghost" size="sm" disabled={shown.length === 0} onClick={() => void generateReportPdf(sheet(), { fileName: `${fileBase}.pdf` })}>
          <Printer size={16} strokeWidth={1.75} /> PDF
        </Button>
      </div>

      {plan && "missing" in plan ? (
        <p role="status" style={{ margin: 0, color: MUTED }}>
          The ledger has no {plan.missing === "cleaning" ? "Cleaning" : "Maintenance"} team yet. Add it under Rental in Ledger setup › Sub-departments, and tag its vouchers to it; its P&L shows here.
        </p>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
            {[
              { label: "Gross profit (RM)", value: tiles ? fmtSenPlain(tiles.grossProfitSen) : null, sub: `${periodName} · ${info.label}`, tone: tiles ? (tiles.grossProfitSen < 0 ? "error" : "success") : "default" },
              { label: "Total income (RM)", value: tiles ? fmtSenPlain(tiles.incomeSen) : null, sub: "Trading income" },
              { label: "Cost of sales (RM)", value: tiles ? fmtSenPlain(tiles.costSen) : null, sub: "Direct costs" },
              { label: "Gross margin", value: tiles ? (tiles.marginPct === null ? "–" : `${tiles.marginPct.toFixed(1)}%`) : null, sub: tiles?.marginPct === null ? "No income in this period" : "Gross profit ÷ income" },
            ].map((s) => (
              <div key={s.label} role="group" aria-label={s.label}>
                <StatCard label={s.label} value={s.value} subtitle={s.sub} tone={(s.tone ?? "default") as "default" | "success" | "error"}
                  pending={loading && !tiles} failed={failed && !tiles} onRetry={retry} />
              </div>
            ))}
          </div>

          {failed && (
            <div role="alert" style={{ color: "var(--c-error)" }}>Part of the statement did not load. <button type="button" onClick={retry}>Retry</button></div>
          )}
          {loading && lines.length === 0 && <div style={{ height: 240, borderRadius: 8, background: "var(--line)", opacity: 0.4 }} aria-hidden />}
          {lines.length > 0 && (
            <div style={{ border: "1px solid var(--line)", borderRadius: 12, overflowX: "auto" }}>
              <table aria-label={info.title} style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left", position: "sticky", left: 0, background: "var(--bg)", zIndex: 1 }}>{info.label} · RM</th>
                    {columns.map((c) => <th key={c.key} style={{ ...th, ...(c.cumulative ? { borderRight: "1px solid var(--line)" } : {}) }}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => (
                    <tr key={l.id} style={rowStyle(l)}>
                      <td style={{ ...td, textAlign: "left", paddingLeft: 12 + Math.max(0, l.depth) * 16, position: "sticky", left: 0, background: "var(--bg)", whiteSpace: "normal", minWidth: 240 }}>{l.label}</td>
                      {columns.map((c) => {
                        const cell = l.cells[c.key];
                        return (
                          <td key={c.key} style={{ ...td, ...(c.cumulative ? { borderRight: "1px solid var(--line)" } : {}) }}>
                            {l.kind === "block" || !cell ? "" : fmtSenPlain(cell.amountSen)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {view === "cleaning" && (
            <p style={{ margin: 0, color: MUTED, fontSize: "var(--fs-13)" }}>
              The cleaning jobs themselves (what each was charged, the cleaners' pay) are on the <Link to="/scm/cleaning-pnl">Cleaning jobs report</Link>.
            </p>
          )}
          <p style={{ margin: 0, color: MUTED, fontSize: "var(--fs-12)" }}>
            {latest === latestOpen ? `${monthWords(latest)} is still open: its figures are to date. ` : ""}From the ledger: a voucher counts in the department and team it is tagged to.
          </p>
        </>
      )}
    </div>
  );
}
