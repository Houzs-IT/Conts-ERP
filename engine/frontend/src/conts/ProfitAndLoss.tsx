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
import { ChevronLeft, ChevronRight, Download, Printer } from "lucide-react";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain } from "../vendor/shared/format";
import { mergeColumns, monthlyLinesAtLevel, monthsBack, pnlLines, type FlatLine, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { monthlyTable, type ReportSheet } from "../vendor/scm/lib/report-sheet";
import { downloadReportXlsx } from "../vendor/scm/lib/report-sheet-xlsx";
import { generateReportPdf } from "../vendor/scm/lib/report-sheet-pdf";
import { useSubDepartments } from "./subDepartmentQueries";
import { BASES, LEDGER_NOTE, RECORDS_DESCRIPTION, recordsNotes, withCleaningCharge, type Basis, type CleaningCharge } from "./cleaningRecords";
import {
  LEVELS, MONTH_NAMES, SPANS, addSplits, lessLines, monthWords, periodColumns, planFor, queryString, rentalSplitLines, splitColumns, splitTilesOf,
  tilesOf, viewInfo, viewOf, type PnlQuery, type RentalSplit, type Span,
} from "./profitAndLoss";

type PnlResponse = Parameters<typeof pnlLines>[0];

/** This month in Malaysia, YYYY-MM. */
const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
const shift = (ym: string, by: number): string => {
  const n = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
/** The first month the page offers: January of last year. */
const FIRST_YEAR = Number(thisMonth().slice(0, 4)) - 1;

/* The design's look (finance, 18 Dec 2026: the P&L canvas), on the engine's own colours, so night mode follows. */
const C = {
  ink: "rgb(var(--eng-ink))", muted: "rgb(var(--eng-ink-muted))", surface: "rgb(var(--eng-surface))", band: "rgb(var(--eng-surface-2))",
  shade: "rgb(var(--eng-surface-dim))", border: "rgb(var(--eng-border))", rule: "rgb(var(--eng-border-subtle))", bad: "var(--c-error)",
};
const box: CSSProperties = { display: "flex", alignItems: "center", border: `1px solid ${C.border}`, borderRadius: 8, background: C.surface };
const seg = (on: boolean): CSSProperties => ({
  border: 0, cursor: "pointer", font: "inherit", fontSize: 13, height: 30, minWidth: 34, padding: "0 12px", borderRadius: 6,
  background: on ? C.ink : "transparent", color: on ? C.surface : C.ink, fontWeight: on ? 600 : 400,
});
const arrowBtn: CSSProperties = { width: 34, height: 36, border: 0, background: "transparent", cursor: "pointer", color: C.ink, display: "flex", alignItems: "center", justifyContent: "center" };
const pickStyle: CSSProperties = { height: 36, border: 0, font: "inherit", fontSize: 13, fontWeight: 500, color: C.ink, background: "transparent", padding: "0 4px" };
const th: CSSProperties = {
  fontSize: 11, letterSpacing: ".06em", textTransform: "uppercase", color: C.muted, fontWeight: 600, textAlign: "right",
  padding: "10px 12px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap", verticalAlign: "bottom",
};
const td: CSSProperties = { fontSize: 13, borderBottom: `1px solid ${C.rule}`, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", textAlign: "right", padding: "8px 6px 8px 12px" };
const pctTd: CSSProperties = { ...td, padding: "8px 12px 8px 4px", fontSize: 11, color: C.muted };

/** How a line is dressed: headings bold, totals banded, the profits shaded with their % beside. */
const rowLook = (l: MonthlyLine): { bg: string; weight: number } => {
  if (l.kind === "net") return { bg: C.shade, weight: 700 };
  if (l.kind === "total") return { bg: C.band, weight: 600 };
  if (l.kind === "block") return { bg: C.surface, weight: 700 };
  if (l.kind === "category") return { bg: C.surface, weight: 600 };
  return { bg: C.surface, weight: 400 };
};

export function ProfitAndLoss() {
  const [params] = useSearchParams();
  const view = viewOf(params.get("view"));
  const info = viewInfo(view);
  const latestOpen = thisMonth();
  const [latest, setLatest] = useState(shift(latestOpen, -1));
  const [span, setSpan] = useState<Span>(1);
  const [level, setLevel] = useState<number>(5);
  const [exportOpen, setExportOpen] = useState(false);
  /* Cleaning's figures from the records or from the ledger (chew, 22 Dec 2026: 照记录, 照总账): cleaningRecords.ts. */
  const [basis, setBasis] = useState<Basis>("records");
  const setMonth = (ym: string) => setLatest(ym > latestOpen ? latestOpen : ym < `${FIRST_YEAR}-01` ? `${FIRST_YEAR}-01` : ym);

  const subs = useSubDepartments();
  const plan = subs.data ? planFor(view, subs.data.subDepartments) : null;
  const periodColumnsAll = useMemo(() => periodColumns(latest, span), [latest, span]);
  const reads: PnlQuery[] = plan && !("missing" in plan) ? [plan.plus, ...plan.minus] : [];

  /* Rental by contract type (finance, 18 Dec 2026): the Unit report's totals, month by month, added up for the period;
     the ledger is read for the period alone (its lines below Gross profit, and LM's account). If the Unit report's
     figures cannot be had, the page says why and shows the ledger's ordinary Rental statement instead. */
  const split = view === "rental";
  const splitMonths = split ? monthsBack(latest, span) : [];
  const splitReads = useQueries({
    queries: splitMonths.map((m) => ({
      queryKey: ["conts-rental-split", m],
      queryFn: () => authedFetch<RentalSplit>(`/accounting/reports/rental-split?month=${m}`),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const splitFailed = splitReads.find((r) => r.isError);
  const splitLoading = splitReads.some((r) => r.isLoading);
  const splitOn = split && !splitFailed;
  const columns = splitOn ? periodColumnsAll.slice(0, 1) : periodColumnsAll;

  /* Cleaning from the records: its cleans for Rental at their internal cost, from the cleaning records, one request per
     column, added to the team's own lines in the ledger. If they cannot be had, the page says why and shows the ledger
     alone. */
  const bases = view === "cleaning";
  const chargeReads = useQueries({
    queries: (bases && basis === "records" ? columns : []).map((col) => ({
      queryKey: ["conts-cleaning-charge", col.from, col.to],
      queryFn: () => authedFetch<CleaningCharge>(`/accounting/reports/cleaning-charge?from=${col.from}&to=${col.to}`),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const chargeFailed = chargeReads.find((r) => r.isError);
  const chargeLoading = chargeReads.some((r) => r.isLoading);
  const recordsOn = bases && basis === "records" && !chargeFailed;

  /* One request per column and per P&L the view reads: the view's own, then each it is less. */
  const results = useQueries({
    queries: columns.flatMap((col) => reads.map((q) => ({
      queryKey: ["conts-pnl", col.from, col.to, q.department ?? "", q.subDepartment ?? ""],
      queryFn: () => authedFetch<PnlResponse>(`/accounting/reports/pnl?from=${col.from}&to=${col.to}${queryString(q)}`),
      staleTime: 30_000,
    }))),
  });
  const loading = subs.isLoading || results.some((r) => r.isLoading) || (splitOn && splitLoading) || (recordsOn && chargeLoading);
  const failed = subs.isError || results.some((r) => r.isError);
  const ledgerColumns: Array<{ key: string; lines: FlatLine[] }> = columns.flatMap((col, i) => {
    const got = reads.map((_, j) => results[i * reads.length + j]?.data);
    if (got.length === 0 || got.some((d) => !d)) return [];
    const [own, ...less] = (got as PnlResponse[]).map(pnlLines);
    return [{ key: col.key, lines: lessLines(own!, less) }];
  });
  const chargeFor = new Map(columns.map((col, i) => [col.key, chargeReads[i]?.data]));
  const perColumn = !recordsOn ? ledgerColumns : chargeLoading ? [] : ledgerColumns.flatMap((c) => {
    const charge = chargeFor.get(c.key);
    return charge ? [{ key: c.key, lines: withCleaningCharge(c.lines, charge) }] : [];
  });
  const splitData = splitOn && !splitLoading ? splitReads.map((r) => r.data).filter((d): d is RentalSplit => !!d) : [];
  const periodLines = perColumn.find((c) => c.key === columns[0]!.key)?.lines;
  const splitLines = splitOn && periodLines && splitData.length === splitMonths.length ? rentalSplitLines(addSplits(splitData), periodLines) : null;
  const lines = splitOn ? (splitLines ?? []) : mergeColumns(perColumn);
  /* The profits as the design writes them: Gross profit, Net profit (the ledger prints them in capitals). */
  const NET_LABEL: Record<string, string> = { "net:gross": "Gross profit", "net:pbt": "Profit before tax", "net:net": "Net profit" };
  const shown = monthlyLinesAtLevel(lines, level).map((l) => (NET_LABEL[l.id] ? { ...l, label: NET_LABEL[l.id]! } : l));
  const period = perColumn.find((c) => c.key === columns[0]!.key);
  const tiles = splitOn ? (splitLines ? splitTilesOf(splitLines) : null) : period ? tilesOf(period.lines) : null;
  const periodName = columns[0]!.label.replace(/^Total /, "");
  const tableColumns = splitOn ? splitColumns(periodName) : columns;

  const basisName = bases ? (recordsOn ? "Records" : "Ledger") : null;
  const fileBase = `pnl-${view}${basisName ? `-${basisName.toLowerCase()}` : ""}-${columns[columns.length - 1]!.key}-to-${latest}`;
  const sheet = (): ReportSheet => ({
    title: info.title,
    subtitle: `${periodName} · level ${level}`,
    meta: [{ label: "Period", value: periodName }, { label: "Department", value: info.label }, ...(basisName ? [{ label: "Figures from", value: basisName }] : [])],
    tables: [monthlyTable(tableColumns, shown, false)],
    fmt: fmtSenPlain,
  });
  const retry = () => { void subs.refetch(); results.forEach((r) => { if (r.isError) void r.refetch(); }); };
  const retrySplit = () => splitReads.forEach((r) => { if (r.isError) void r.refetch(); });
  const retryCharge = () => chargeReads.forEach((r) => { if (r.isError) void r.refetch(); });

  const name = info.title.replace(/^Profit and loss · /, "");
  const years = Array.from({ length: Number(latestOpen.slice(0, 4)) - FIRST_YEAR + 1 }, (_, i) => String(FIRST_YEAR + i));
  /* The profits carry their % of income beside them (the design); the other lines carry none. */
  const withPct = (l: MonthlyLine) => l.kind === "net";
  const stats = tiles ? [
    { name: "GROSS PROFIT", v: fmtSenPlain(tiles.grossProfitSen), unit: "RM ", note: `${periodName} · ${info.label}`, dark: true },
    { name: "TOTAL INCOME", v: fmtSenPlain(tiles.incomeSen), unit: "RM ", note: splitOn ? "Unit managing income" : "Trading income" },
    { name: "COST OF SALES", v: fmtSenPlain(tiles.costSen), unit: "RM ", note: splitOn ? "Rental (cost): owner payout" : "Direct costs" },
    { name: "GROSS MARGIN", v: tiles.marginPct === null ? "–" : `${tiles.marginPct.toFixed(1)}%`, unit: "", note: tiles.marginPct === null ? "No income in this period" : "Gross profit ÷ income" },
  ] : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px 20px" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600 }}>Profit and loss <span style={{ color: C.muted, fontWeight: 400 }}>· {name}</span></h1>
          <div style={{ fontSize: 14, color: C.muted, marginTop: 2 }}>{recordsOn ? RECORDS_DESCRIPTION : info.description}</div>
        </div>
        <div role="toolbar" aria-label="Period and level" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 13 }}>
          {bases && (
            <div role="group" aria-label="Figures from" style={{ ...box, padding: 2 }}>
              {BASES.map((b) => <button key={b.id} type="button" style={seg(b.id === basis)} aria-pressed={b.id === basis} title={b.title} onClick={() => setBasis(b.id)}>{b.label}</button>)}
            </div>
          )}
          <div style={box}>
            <button type="button" style={arrowBtn} aria-label="Previous month" disabled={latest <= `${FIRST_YEAR}-01`} onClick={() => setMonth(shift(latest, -1))}><ChevronLeft size={14} strokeWidth={2.5} /></button>
            <select aria-label="Month" style={pickStyle} value={Number(latest.slice(5, 7))} onChange={(e) => setMonth(`${latest.slice(0, 4)}-${e.target.value.padStart(2, "0")}`)}>
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1} disabled={`${latest.slice(0, 4)}-${String(i + 1).padStart(2, "0")}` > latestOpen}>{m}</option>
              ))}
            </select>
            <select aria-label="Year" style={{ ...pickStyle, borderLeft: `1px solid ${C.rule}`, paddingLeft: 8 }} value={latest.slice(0, 4)} onChange={(e) => setMonth(`${e.target.value}-${latest.slice(5, 7)}`)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" style={arrowBtn} aria-label="Next month" disabled={latest >= latestOpen} onClick={() => setMonth(shift(latest, 1))}><ChevronRight size={14} strokeWidth={2.5} /></button>
          </div>
          <div role="group" aria-label="Months shown" style={{ ...box, padding: 2 }}>
            {SPANS.map((n) => <button key={n} type="button" style={seg(n === span)} aria-pressed={n === span} onClick={() => setSpan(n)}>{n === 1 ? "1 month" : `${n} months`}</button>)}
          </div>
          <div role="group" aria-label="Level" style={{ display: "flex", alignItems: "center", gap: 6, color: C.muted }}>Level
            <div style={{ ...box, padding: 2 }}>
              {LEVELS.map((n) => <button key={n} type="button" style={{ ...seg(n === level), padding: "0 8px" }} aria-pressed={n === level} onClick={() => setLevel(n)}>L{n}</button>)}
            </div>
          </div>
          <div style={{ position: "relative" }}>
            <button type="button" aria-haspopup="menu" aria-expanded={exportOpen} disabled={shown.length === 0} onClick={() => setExportOpen((o) => !o)}
              style={{ ...box, height: 36, padding: "0 12px", font: "inherit", fontSize: 13, color: C.ink, cursor: "pointer" }}>Export</button>
            {exportOpen && (
              <div role="menu" style={{ position: "absolute", right: 0, top: 40, zIndex: 5, ...box, flexDirection: "column", alignItems: "stretch", padding: 4, minWidth: 120 }}>
                <button type="button" role="menuitem" style={{ ...seg(false), textAlign: "left", display: "flex", alignItems: "center", gap: 8 }}
                  onClick={() => { setExportOpen(false); void downloadReportXlsx(sheet(), `${fileBase}.xlsx`); }}><Download size={14} strokeWidth={1.75} /> Excel</button>
                <button type="button" role="menuitem" style={{ ...seg(false), textAlign: "left", display: "flex", alignItems: "center", gap: 8 }}
                  onClick={() => { setExportOpen(false); void generateReportPdf(sheet(), { fileName: `${fileBase}.pdf` }); }}><Printer size={14} strokeWidth={1.75} /> PDF</button>
              </div>
            )}
          </div>
        </div>
      </div>

      {plan && "missing" in plan ? (
        <p role="status" style={{ margin: 0, color: C.muted }}>
          The ledger has no {plan.missing === "cleaning" ? "Cleaning" : "Maintenance"} team yet. Add it under Rental in Ledger setup › Sub-departments, and tag its vouchers to it; its P&L shows here.
        </p>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            {(stats.length ? stats : ["GROSS PROFIT", "TOTAL INCOME", "COST OF SALES", "GROSS MARGIN"].map((n, i) => ({ name: n, v: loading ? "…" : "–", unit: "", note: " ", dark: i === 0 }))).map((t) => (
              <div key={t.name} role="group" aria-label={t.name.charAt(0) + t.name.slice(1).toLowerCase()}
                style={{ borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 6, background: t.dark ? C.ink : C.surface, color: t.dark ? C.surface : C.ink }}>
                <span style={{ fontSize: 11, letterSpacing: ".12em", fontWeight: 600, opacity: t.dark ? 0.8 : 1, color: t.dark ? "inherit" : C.muted }}>{t.name}</span>
                <span style={{ fontSize: 24, fontWeight: 700 }}><span style={{ fontSize: 12, fontWeight: 500 }}>{t.unit}</span>{t.v}</span>
                <span style={{ fontSize: 12, opacity: t.dark ? 0.8 : 1, color: t.dark ? "inherit" : C.muted }}>{t.note}</span>
              </div>
            ))}
          </div>

          {splitFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The Unit report figures for {periodName} did not load ({splitFailed.error instanceof Error ? splitFailed.error.message : "no answer"}), so this is the ledger's ordinary Rental statement. <button type="button" onClick={retrySplit}>Retry</button>
            </div>
          )}
          {chargeFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The cleaning records for {periodName} did not load ({chargeFailed.error instanceof Error ? chargeFailed.error.message : "no answer"}), so this is the ledger alone. <button type="button" onClick={retryCharge}>Retry</button>
            </div>
          )}
          {failed && (
            <div role="alert" style={{ color: C.bad }}>Part of the statement did not load. <button type="button" onClick={retry}>Retry</button></div>
          )}
          {loading && lines.length === 0 && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
          {lines.length > 0 && (
            <div style={{ overflowX: "auto", scrollbarWidth: "thin", paddingBottom: 4, background: C.surface, borderRadius: 14, boxShadow: "0 1px 2px rgba(18,23,20,.06)" }}>
              <table aria-label={info.title} style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left", position: "sticky", left: 0, zIndex: 2, background: C.surface, boxShadow: `1px 0 0 ${C.rule}` }}>{info.label} P&L</th>
                    {tableColumns.map((c) => (
                      <th key={c.key} colSpan={2} style={{ ...th, background: c.cumulative ? C.band : C.surface, borderLeft: `1px solid ${C.rule}` }}>
                        {c.label}
                        {"sub" in c && typeof c.sub === "string" && <div style={{ fontSize: 11, letterSpacing: 0, textTransform: "none", fontWeight: 400, color: C.muted, marginTop: 2 }}>{c.sub}</div>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => {
                    const look = rowLook(l);
                    return (
                      <tr key={l.id} style={{ background: look.bg }}>
                        <td style={{ ...td, textAlign: "left", padding: `8px 12px 8px ${14 + Math.max(0, l.depth - 1) * 16 + (l.depth > 0 ? 16 : 0)}px`, fontWeight: look.weight, position: "sticky", left: 0, zIndex: 1, background: look.bg, boxShadow: `1px 0 0 ${C.rule}`, whiteSpace: "normal", minWidth: 240 }}>{l.label}</td>
                        {tableColumns.map((c) => {
                          const cell = l.cells[c.key];
                          /* The split's own lines: a contract type with no figure on the line (PS and LM have no Rental (Cost)) shows a dash. */
                          const dash = !cell && l.id.startsWith("split:") && l.kind !== "block";
                          const band = c.cumulative && l.kind !== "net" && l.kind !== "total" ? C.band : undefined;
                          const v = dash ? "–" : l.kind === "block" || !cell ? "" : fmtSenPlain(cell.amountSen);
                          return [
                            <td key={`${c.key}-v`} style={{ ...td, fontWeight: look.weight, borderLeft: `1px solid ${C.rule}`, ...(band ? { background: band } : {}), color: cell && cell.amountSen < 0 && l.kind === "net" ? C.bad : "inherit" }}>{v}</td>,
                            <td key={`${c.key}-p`} style={{ ...pctTd, ...(band ? { background: band } : {}) }}>{cell && withPct(l) && cell.pct !== null ? `${cell.pct.toFixed(1)}%` : ""}</td>,
                          ];
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {view === "cleaning" && (
            <p style={{ margin: 0, color: C.muted, fontSize: 13 }}>
              The cleans themselves, one by one, are on the <Link to="/scm/cleaning-pnl">Cleaning jobs report</Link>.
            </p>
          )}
          <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>
            {latest === latestOpen ? `${monthWords(latest)} is still open: its figures are to date. ` : ""}
            {splitOn
              ? "PS: the Unit report's Operator share. LT and R2R: their Net Income on the Unit report, less the Owner payout as Rental (Cost). LM: ledger account 550-0060 Long Term Income. Below Gross profit: Rental's own ledger lines, in Total rental."
              : recordsOn ? recordsNotes(chargeFor.get(columns[0]!.key)).join(" ")
              : bases ? LEDGER_NOTE
              : "From the ledger: a voucher counts in the department and team it is tagged to."}
          </p>
        </>
      )}
    </div>
  );
}
