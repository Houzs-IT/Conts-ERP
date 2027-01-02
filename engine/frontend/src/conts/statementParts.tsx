// Conts only (not part of Houzs's code): what the statement pages are made of. Profit and loss (ProfitAndLoss.tsx; the
// design approved on the P&L canvas, finance, 18 Dec 2026) and Receipts and payments (ReceiptsAndPayments.tsx; owner,
// 28 Dec 2026: the same format as the P&L) are drawn with the same parts, so they stay one design:
//   · useStatementPeriod — the month, how many months back (1, 3, 6, 12, or the fiscal year to date) and the level (L1–L5);
//   · StatementHead      — the title, and the toolbar that sets them, with Excel and PDF;
//   · DepartmentRow      — the departments, one of them picked;
//   · StatTiles          — the four figures for the period;
//   · SideTable          — a small table beside the statement;
//   · ChecksCard         — what finance should check beside it;
//   · StatementTable     — one column for one month, or the months together first and then each month, newest first; or
//                          several columns for each of them, under its name.
// A figure is the positive amount it is; only one below zero prints in parentheses (fmtSenPlain, as every Finance report).
import { Fragment, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, Download, Printer } from "lucide-react";
import { fmtSenPlain } from "../vendor/shared/format";
import { monthsBack, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { downloadReportXlsx } from "../vendor/scm/lib/report-sheet-xlsx";
import { generateReportPdf } from "../vendor/scm/lib/report-sheet-pdf";
import { fiscalYearStart, useLedgerSettings } from "./ledgerSettings";
import { shiftMonth } from "./months";
import { VisibleWidth } from "./VisibleWidth";
import { headerRuns } from "../components/dataTableHeaderGroups";
import {
  LEVELS, MONTH_NAMES, PNL_VIEWS, SPANS, cellOf, monthWords, periodColumns, periodWords, spanLabel, spanMonths,
  type PnlView, type PnlViewInfo, type SideColumn, type Span, type Tiles,
} from "./profitAndLossData";
import { useToday } from "../lib/useToday";

/* The design's look, on the engine's own colours, so night mode follows. */
export const C = {
  ink: "rgb(var(--eng-ink))", muted: "rgb(var(--eng-ink-muted))", surface: "rgb(var(--eng-surface))", band: "rgb(var(--eng-surface-2))",
  shade: "rgb(var(--eng-surface-dim))", border: "rgb(var(--eng-border))", rule: "rgb(var(--eng-border-subtle))", bad: "var(--c-error)",
};
const box: CSSProperties = { display: "flex", alignItems: "center", border: `1px solid ${C.border}`, borderRadius: 8, background: C.surface };
const seg = (on: boolean): CSSProperties => ({
  border: 0, cursor: "pointer", font: "inherit", fontSize: 13, height: 30, minWidth: 34, padding: "0 12px", borderRadius: 6, whiteSpace: "nowrap",
  background: on ? C.ink : "transparent", color: on ? C.surface : C.ink, fontWeight: on ? 600 : 400,
});
const arrowBtn: CSSProperties = { width: 34, height: 36, border: 0, background: "transparent", cursor: "pointer", color: C.ink, display: "flex", alignItems: "center", justifyContent: "center" };
const pickStyle: CSSProperties = { height: 36, border: 0, font: "inherit", fontSize: 13, fontWeight: 500, color: C.ink, background: "transparent", padding: "0 4px" };
export const th: CSSProperties = {
  fontSize: 11, letterSpacing: ".06em", textTransform: "uppercase", color: C.muted, fontWeight: 600, textAlign: "right",
  padding: "10px 12px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap", verticalAlign: "bottom",
};
export const td: CSSProperties = { fontSize: 13, borderBottom: `1px solid ${C.rule}`, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", textAlign: "right", padding: "8px 6px 8px 12px" };
const pctTd: CSSProperties = { ...td, padding: "8px 12px 8px 4px", fontSize: 11, color: C.muted };

export const card: CSSProperties = { overflowX: "auto", scrollbarWidth: "thin", paddingBottom: 4, background: C.surface, borderRadius: 14, boxShadow: "0 1px 2px rgba(18,23,20,.06)" };
/** Where a name starts, a step in for each heading it is under. `layered`: of a statement with more of them than the Profit and
    loss, where a phone has no room for whole steps. */
const nameLeft = (depth: number, layered = false): string => `calc(14px + ${depth} * ${layered ? "min(16px, 2vw)" : "16px"})`;
const indent = (depth: number, layered = false): string => `8px 12px 8px ${nameLeft(depth, layered)}`;

/** How a line is dressed: headings bold, totals banded, the profits shaded. `layered`: a heading is a subtotal, and banded as
    one. */
const rowLook = (l: StatementLine, layered = false): { bg: string; weight: number } => {
  if (l.kind === "net") return { bg: C.shade, weight: 700 };
  if (l.kind === "total" || l.hint) return { bg: C.band, weight: 600 };
  if (l.kind === "block") return { bg: C.surface, weight: 700 };
  if (l.kind === "category") return { bg: layered ? C.band : C.surface, weight: 600 };
  return { bg: C.surface, weight: 400 };
};

/* ── The period ────────────────────────────────────────────────────────── */

/** The months a statement page shows, and the level its lines are cut to. */
export function useStatementPeriod() {
  const latestOpen = useToday().slice(0, 7);
  const [picked, setPicked] = useState(shiftMonth(latestOpen, -1));
  const [span, setSpan] = useState<Span>(1);
  const [level, setLevel] = useState<number>(5);
  /* The day the books start and the fiscal year's end: nothing is asked of the ledger before they are known. No month before
     that day: the day before it holds the opening entry, last year's whole figures (finance, 21 Dec 2026). */
  const settings = useLedgerSettings();
  const start = settings.data?.ledgerStartDate ?? null;
  /* The first month the page offers: the one the books start in; with no such day set, January of last year. */
  const startMonth = start ? start.slice(0, 7) : `${Number(latestOpen.slice(0, 4)) - 1}-01`;
  const first = startMonth > latestOpen ? latestOpen : startMonth;
  const within = (ym: string): string => (ym > latestOpen ? latestOpen : ym < first ? first : ym);
  const latest = within(picked);
  const asked = settings.data ? spanMonths(span, latest, settings.data.fiscalYearEndMonth) : 1;
  const months = monthsBack(latest, asked, start);
  const columns = useMemo(() => periodColumns(latest, asked, start), [latest, asked, start]);
  return {
    settings, first, latest, latestOpen, span, setSpan, level,
    setLevel: (to: number): void => setLevel(to),
    setMonth: (ym: string) => setPicked(within(ym)),
    /** Newest first. */
    months,
    /** The period's own column first, then its months when there are several. */
    columns,
    /** "Nov 2026", "Sep–Nov 2026". */
    words: periodWords(columns[0]!),
    /** What the page says of the months themselves; null when there is nothing to say. */
    cut: months.length < asked ? `The books start in ${monthWords(startMonth)}, so earlier months are not shown.` : null,
    open: latest === latestOpen ? `${monthWords(latest)} is still open: its figures are to date.` : null,
  };
}
export type StatementPeriod = ReturnType<typeof useStatementPeriod>;

/* ── The heading and its toolbar ───────────────────────────────────────── */

/** A choice among a few: one of them is always on. */
export function Choice<T extends string>({ label, options, value, onChange }: {
  label: string; options: ReadonlyArray<{ id: T; label: string; title?: string }>; value: T; onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} style={{ ...box, padding: 2, flexWrap: "wrap" }}>
      {options.map((o) => <button key={o.id} type="button" style={seg(o.id === value)} aria-pressed={o.id === value} title={o.title} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

/** A button of the toolbar. */
export const ToolButton = (props: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" {...props} style={{ ...box, height: 36, padding: "0 12px", font: "inherit", fontSize: 13, color: C.ink, cursor: "pointer" }} />
);

function MonthPicker({ period }: { period: StatementPeriod }) {
  const { first, latest, latestOpen, setMonth } = period;
  const firstYear = Number(first.slice(0, 4));
  const years = Array.from({ length: Number(latestOpen.slice(0, 4)) - firstYear + 1 }, (_, i) => String(firstYear + i));
  const outside = (ym: string): boolean => ym > latestOpen || ym < first;
  return (
    <div style={box}>
      <button type="button" style={arrowBtn} aria-label="Previous month" disabled={latest <= first} onClick={() => setMonth(shiftMonth(latest, -1))}><ChevronLeft size={14} strokeWidth={2.5} /></button>
      <select aria-label="Month" style={pickStyle} value={Number(latest.slice(5, 7))} onChange={(e) => setMonth(`${latest.slice(0, 4)}-${e.target.value.padStart(2, "0")}`)}>
        {MONTH_NAMES.map((m, i) => (
          <option key={m} value={i + 1} disabled={outside(`${latest.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`)}>{m}</option>
        ))}
      </select>
      <select aria-label="Year" style={{ ...pickStyle, borderLeft: `1px solid ${C.rule}`, paddingLeft: 8 }} value={latest.slice(0, 4)} onChange={(e) => setMonth(`${e.target.value}-${latest.slice(5, 7)}`)}>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <button type="button" style={arrowBtn} aria-label="Next month" disabled={latest >= latestOpen} onClick={() => setMonth(shiftMonth(latest, 1))}><ChevronRight size={14} strokeWidth={2.5} /></button>
    </div>
  );
}

/** Excel or PDF, of what the page shows; none while there is nothing to save. */
function ExportMenu({ file }: { file: { name: string; sheet: () => ReportSheet } | null }) {
  const [open, setOpen] = useState(false);
  const item = { ...seg(false), textAlign: "left", display: "flex", alignItems: "center", gap: 8 } as const;
  return (
    <div style={{ position: "relative" }}>
      <ToolButton aria-haspopup="menu" aria-expanded={open} disabled={file === null} onClick={() => setOpen((o) => !o)}>Export</ToolButton>
      {open && file && (
        <div role="menu" style={{ position: "absolute", right: 0, top: 40, zIndex: 5, ...box, flexDirection: "column", alignItems: "stretch", padding: 4, minWidth: 120 }}>
          <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); void downloadReportXlsx(file.sheet(), `${file.name}.xlsx`); }}><Download size={14} strokeWidth={1.75} /> Excel</button>
          <button type="button" role="menuitem" style={item} onClick={() => { setOpen(false); void generateReportPdf(file.sheet(), { fileName: `${file.name}.pdf` }); }}><Printer size={14} strokeWidth={1.75} /> PDF</button>
        </div>
      )}
    </div>
  );
}

export function StatementHead({ title, name, description, period, file, children }: {
  /** "Profit and loss", then the part of the company the page is for. */
  title: string; name: string; description: string;
  period: StatementPeriod;
  file: { name: string; sheet: () => ReportSheet } | null;
  /** A switch of the page's own, before the month. */
  children?: ReactNode;
}) {
  const { latest, settings, span, setSpan, level, setLevel } = period;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px 20px" }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600 }}>{title} <span style={{ color: C.muted, fontWeight: 400 }}>· {name}</span></h1>
        <div style={{ fontSize: 14, color: C.muted, marginTop: 2 }}>{description}</div>
      </div>
      <div role="toolbar" aria-label="Period and level" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 13 }}>
        {children}
        <MonthPicker period={period} />
        <div role="group" aria-label="Months shown" style={{ ...box, padding: 2, flexWrap: "wrap" }}>
          {SPANS.map((n) => (
            <button key={n} type="button" style={seg(n === span)} aria-pressed={n === span} onClick={() => setSpan(n)}
              title={n === "ytd" && settings.data ? `From ${monthWords(fiscalYearStart(`${latest}-01`, settings.data.fiscalYearEndMonth))}, the first month of the fiscal year` : undefined}>{spanLabel(n)}</button>
          ))}
        </div>
        <div role="group" aria-label="Level" style={{ display: "flex", alignItems: "center", gap: 6, color: C.muted }}>Level
          <div style={{ ...box, padding: 2 }}>
            {LEVELS.map((n) => <button key={n} type="button" style={{ ...seg(n === level), padding: "0 8px" }} aria-pressed={n === level} aria-label={`Level ${n}`} onClick={() => setLevel(n)}>{n}</button>)}
          </div>
        </div>
        <ExportMenu file={file} />
      </div>
    </div>
  );
}

/** The page's department, picked on the page (owner, 29 Dec 2026) and kept in its address; the period stays as it is. `views`:
    the departments there are. */
export function DepartmentRow({ view, views = PNL_VIEWS }: { view: PnlView; views?: readonly PnlViewInfo[] }) {
  const [, setParams] = useSearchParams();
  return (
    <div style={{ display: "flex" }}>
      <Choice label="Department" value={view} options={views.map((v) => ({ id: v.id, label: v.label }))} onChange={(v) => setParams({ view: v }, { replace: true })} />
    </div>
  );
}

/* ── The figures ───────────────────────────────────────────────────────── */

export type Stat = { name: string; v: string; unit: string; note: string; dark?: boolean };

/** The Profit and loss's four: a profit, what it is a profit on, what comes off it, and the margin. `says`: what the last three
    say under theirs; `of`: what the first does, the period and the department. */
export function profitStats(tiles: Tiles | null, { names, says }: { names: readonly string[]; says: readonly string[] }, of: string, isLoading: boolean): Stat[] {
  if (!tiles) return names.map((name, i) => ({ name, v: isLoading ? "…" : "–", unit: "", note: " ", dark: i === 0 }));
  const { profitSen, incomeSen, costSen, marginPct } = tiles;
  return [
    { name: names[0]!, v: fmtSenPlain(profitSen), unit: "RM ", note: of, dark: true },
    { name: names[1]!, v: fmtSenPlain(incomeSen), unit: "RM ", note: says[0]! },
    { name: names[2]!, v: fmtSenPlain(costSen), unit: "RM ", note: says[1]! },
    { name: names[3]!, v: marginPct === null ? "–" : `${marginPct.toFixed(1)}%`, unit: "", note: marginPct === null ? "No income in this period" : says[2]! },
  ];
}

/** The figures on top, the first of them the dark one. */
export function StatTiles({ stats }: { stats: readonly Stat[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
      {stats.map((t) => (
        <div key={t.name} role="group" aria-label={t.name.charAt(0) + t.name.slice(1).toLowerCase()}
          style={{ borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 6, background: t.dark ? C.ink : C.surface, color: t.dark ? C.surface : C.ink }}>
          <span style={{ fontSize: 11, letterSpacing: ".12em", fontWeight: 600, opacity: t.dark ? 0.8 : 1, color: t.dark ? "inherit" : C.muted }}>{t.name}</span>
          <span style={{ fontSize: 24, fontWeight: 700 }}><span style={{ fontSize: 12, fontWeight: 500 }}>{t.unit}</span>{t.v}</span>
          <span style={{ fontSize: 12, opacity: t.dark ? 0.8 : 1, color: t.dark ? "inherit" : C.muted }}>{t.note}</span>
        </div>
      ))}
    </div>
  );
}

/** A small table beside the statement: a name, then plain amounts. `to`: the page a name opens (a department's, an
    account's ledger). */
export function SideTable({ title, columns, rows }: { title: string; columns: readonly SideColumn[]; rows: ReadonlyArray<MonthlyLine & { to?: string }> }) {
  return (
    <div style={card}>
      <table aria-label={title} style={{ width: "100%", borderCollapse: "collapse", minWidth: columns.length > 1 ? 760 : 0 }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "left" }}>{title}</th>
            {columns.map((c) => <th key={c.key} style={th}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => {
            const look = rowLook(l);
            return (
              <tr key={l.id} style={{ background: look.bg }}>
                <td style={{ ...td, textAlign: "left", padding: indent(l.depth), fontWeight: look.weight, whiteSpace: "normal" }}>
                  {l.to ? <Link to={l.to} className="hover:underline" style={{ color: "inherit" }}>{l.label}</Link> : l.label}
                </td>
                {columns.map((c) => {
                  const sen = l.cells[c.key]?.amountSen;
                  const loss = (c.profit ?? l.kind === "net") && (sen ?? 0) < 0;
                  return <td key={c.key} style={{ ...td, paddingRight: 12, fontWeight: look.weight, color: loss ? C.bad : "inherit" }}>{sen === undefined ? "" : fmtSenPlain(sen)}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What finance should check beside the statement. `children`: what the page adds under the list. */
export function ChecksCard({ checks, children }: { checks: readonly string[]; children?: ReactNode }) {
  return (
    <section aria-label="Checks" style={{ ...card, padding: "14px 18px 16px", fontSize: 13 }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>Checks</h2>
      {checks.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc", display: "flex", flexDirection: "column", gap: 6 }}>{checks.map((c) => <li key={c}>{c}</li>)}</ul>}
      {children}
    </section>
  );
}

const percent = (pct: number | null): string => (pct === null ? "" : `${pct.toFixed(1)}%`);

/** A column of the statement. `headerGroup`: the months it is of, written once over the columns side by side that have the
    same; `share`: each line's share, beside a month alone. */
export type StatementColumn = MonthColumn & { sub?: string; headerGroup?: string; share?: true };
/** A line of the statement. `hint`: a word after its name, on a subtotal among the names. */
export type StatementLine = MonthlyLine & { hint?: string };

/** The names stay put while the months scroll, so on a phone they leave room for a figure beside them. */
const NAMES_WIDTH = "min(240px, 45vw)";

/** What a click on a line's name does. `open`: whether what is under it shows, with an arrow that says so. */
export type NameClick = { open: boolean; act: () => void };
const ARROW = 14, ARROW_GAP = 6;
function LineName({ line, click }: { line: StatementLine; click: NameClick | null }) {
  const name = <>{line.label}{line.hint && <span style={{ fontSize: 11, fontWeight: 400, color: C.muted, whiteSpace: "nowrap" }}>{" "}{line.hint}</span>}</>;
  if (!click) return name;
  const Arrow = click.open ? ChevronDown : ChevronRight;
  return (
    <button type="button" className="hover:underline" aria-expanded={click.open} onClick={click.act}
      style={{ border: 0, background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", display: "flex", gap: ARROW_GAP, width: "100%", textAlign: "left" }}>
      <span aria-hidden style={{ flex: "none", width: ARROW, paddingTop: 2, color: C.muted }}><Arrow size={ARROW} strokeWidth={2.5} /></span>
      <span>{name}</span>
    </button>
  );
}

/** Whether a table is no wider than the box it is in, so that the box needs no sideways scroll. */
function useFits(watch: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [fits, setFits] = useState(false);
  useEffect(() => {
    const [outer, inner] = [box.current, table.current];
    if (!watch || !outer || !inner || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => setFits(inner.offsetWidth <= outer.clientWidth));
    seen.observe(outer);
    seen.observe(inner);
    return () => seen.disconnect();
  }, [watch]);
  return { box, table, fits };
}

/** The statement. `pct`: a % beside each amount (the P&L's). `names`: what a click on a line's name does, null where nothing.
    `under`: what is open right under a line, as wide as can be seen, starting where its name does. `pinHead`: a long one keeps
    its months at the top of the page while its lines go by, where it is not wider than the page; for columns with no heading
    over them. `layered`: one with subtotals under subtotals, each on a band, its names stepping in less on a phone. Once there
    are many columns, its and those under headings are closer together. */
export function StatementTable<L extends StatementLine>({ title, heading, columns, lines, pct: withPct = false, names, under, pinHead = false, layered = false }: {
  title: string; heading: string; columns: readonly StatementColumn[]; lines: readonly L[]; pct?: boolean;
  names?: (line: L) => NameClick | null;
  under?: (line: L) => ReactNode;
  pinHead?: boolean;
  layered?: boolean;
}) {
  const { box: scroller, table, fits } = useFits(pinHead);
  /* Under the app's own bars, or at the very top inside Property OS (embed.css). A cell that stays put leaves its border
     behind, so its line is a shadow. */
  const pinned = fits ? { className: "sticky top-14 lg:top-[52px]", style: { zIndex: 2, borderBottom: 0, boxShadow: `inset 0 -1px 0 ${C.border}` } } : null;
  const across = withPct ? 2 : 1;
  const groups = headerRuns(columns, 0, 0);
  const closer = (layered || groups.length > 0) && columns.length > 6;
  /* The line on a column's left, darker where the columns under a heading start. */
  const borderLeft = columns.map((_, i) => `1px solid ${groups.some((g) => g.from === i) ? C.border : C.rule}`);
  const namesHead = (
    <th rowSpan={groups.length > 0 ? 2 : 1} className={pinned?.className} style={{ ...th, textAlign: "left", position: "sticky", left: 0, zIndex: 2, background: C.surface, boxShadow: `1px 0 0 ${C.rule}`, ...pinned?.style }}>{heading}</th>
  );
  return (
    <div ref={scroller} style={fits ? { ...card, overflowX: "clip", overflowY: "clip" } : card}>
      <table ref={table} aria-label={title} style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          {groups.length > 0 && (
            <tr>
              {namesHead}
              {groups.map((g) => (
                <th key={g.from} scope="colgroup" colSpan={(g.to - g.from + 1) * across} style={{ ...th, textAlign: "center", color: C.ink, borderBottom: `1px solid ${C.rule}`, borderLeft: borderLeft[g.from] }}>
                  {/* In sight beside the names for as long as one of its columns is. */}
                  <span style={{ display: "inline-block", position: "sticky", left: `calc(${NAMES_WIDTH} + 12px)`, right: 12 }}>{g.label}</span>
                </th>
              ))}
            </tr>
          )}
          <tr>
            {groups.length === 0 && namesHead}
            {columns.map((c, i) => (
              <th key={c.key} colSpan={across} className={pinned?.className} style={{ ...th, ...(closer ? { padding: "10px 8px" } : {}), background: c.cumulative ? C.band : C.surface, borderLeft: borderLeft[i], ...pinned?.style }}>
                {c.label}
                {c.sub && <div style={{ fontSize: 11, letterSpacing: 0, textTransform: "none", fontWeight: 400, color: C.muted, marginTop: 2, ...(layered ? { whiteSpace: "normal", textWrap: "balance" } : {}) }}>{c.sub.replace(" ·", "\u00a0·")}</div>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const look = rowLook(l, layered);
            const below = under?.(l);
            return (
              <Fragment key={l.id}>
                <tr style={{ background: look.bg }}>
                  <td style={{ ...td, textAlign: "left", padding: indent(l.depth, layered), fontWeight: look.weight, position: "sticky", left: 0, zIndex: 1, background: look.bg, boxShadow: `1px 0 0 ${C.rule}`, whiteSpace: "normal", minWidth: NAMES_WIDTH }}><LineName line={l} click={names?.(l) ?? null} /></td>
                  {columns.map((c, i) => {
                    const own: CSSProperties = { ...td, ...(closer ? { padding: withPct ? "8px 4px 8px 8px" : 8 } : withPct ? {} : { paddingRight: 12 }), borderLeft: borderLeft[i] };
                    if (c.share) return <td key={c.key} style={{ ...own, color: C.muted }}>{percent(l.cells[c.key]?.pct ?? null)}</td>;
                    const { amountSen, text, pct } = cellOf(l, c.key);
                    const band = c.cumulative && l.kind !== "net" && l.kind !== "total" ? { background: C.band } : {};
                    return [
                      <td key={`${c.key}-v`} style={{ ...own, ...band, fontWeight: look.weight, color: (amountSen ?? 0) < 0 && l.kind === "net" ? C.bad : "inherit" }}>{amountSen === null ? text : fmtSenPlain(amountSen)}</td>,
                      ...(withPct ? [<td key={`${c.key}-p`} style={{ ...pctTd, ...(closer ? { padding: "8px 8px 8px 4px" } : {}), ...band }}>{percent(pct)}</td>] : []),
                    ];
                  })}
                </tr>
                {below && (
                  <tr>
                    <td colSpan={1 + columns.length * across} style={{ borderBottom: `1px solid ${C.rule}`, padding: "6px 12px 14px", background: C.surface }}>
                      <VisibleWidth scrollRef={scroller}>
                        <div style={{ overflowX: "auto", scrollbarWidth: "thin", marginLeft: `min(${nameLeft(l.depth, layered)} + ${ARROW + ARROW_GAP - 12}px, max(12px, 100vw - 600px))` }}>{below}</div>
                      </VisibleWidth>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
