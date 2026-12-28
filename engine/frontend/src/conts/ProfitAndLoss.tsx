// Conts only (not part of Houzs's code): Profit and loss by department — /scm/pnl?view=overall|rental|cleaning|
// maintenance|renovation|company (finance, 18 Dec 2026; the design approved on the P&L canvas). Property OS lists the
// views under Finance › Reports › Profit and loss; the view is chosen there, not on the page. What each view reads, and
// why Rental is worked out as Rental less its two teams: profitAndLossData.ts.
//
// The page, in the parts every statement page has (statementParts.tsx): the period, the level and Excel / PDF; four figures
// for the period (gross profit, income, cost of sales, gross margin); on Overall, each department's totals; then the
// statement; on Rental, what sets its profit apart from the ledger's. Rental, Cleaning and Maintenance have a switch (chew,
// 22 Dec 2026): from the records, which they open on, or from the ledger (pnlRecords.ts); from the records, a team's page
// ends with what finance should check. Every other column is the ledger's own P&L for its period, so it never argues with
// the General Ledger.
import { useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain, fmtDate } from "../vendor/shared/format";
import { mergeColumns, monthlyLinesAtLevel, pnlLines, type FlatLine } from "../vendor/scm/lib/report-monthly";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { useSubDepartments } from "./subDepartmentQueries";
import { C, Choice, SideTable, StatTiles, StatementHead, StatementTable, card, td, th, useStatementPeriod, type Stat } from "./statementParts";
import { BASIS_LABEL, CHECKS_PATH, LEDGER_TITLE, TEAM_RECORDS, checkLines, recordsSideOf, withRecordsIncome, type Basis, type CheckedLine, type CleaningChecks } from "./pnlRecords";
import {
  COMPARISON_COLUMN, addSplits, ledgerComparison, recordsLines, recordsNotes, splitColumns, splitTilesOf, typeLines, typeNotes,
  type RentalLedger, type RentalSplit,
} from "./pnlRental";
import {
  departmentRows, lessLines, planFor, queryString, sideSheet, statementSheet, tilesOf, viewInfo, viewName, viewOf, type PnlPart, type PnlQuery,
} from "./profitAndLossData";

type PnlResponse = Parameters<typeof pnlLines>[0] & { departments?: PnlPart[] };

/** The four figures on top: their names, and what the last three say under theirs. Rental's from the records are its own. */
const TILES = {
  ledger: { names: ["GROSS PROFIT", "TOTAL INCOME", "COST OF SALES", "GROSS MARGIN"], says: ["Trading income", "Direct costs", "Gross profit ÷ income"] },
  split: { names: ["OPERATOR INCOME", "TOTAL INCOME", "DEDUCTIONS AND OWNERS' PART", "OPERATOR MARGIN"], says: ["Income on the Unit report", "With late changes to earlier months", "Operator income ÷ income"] },
} as const;

/** Costs worth a look, one by one, under the Checks. */
function CheckedLines({ title, lines }: { title: string; lines: readonly CheckedLine[] }) {
  const left: CSSProperties = { ...td, textAlign: "left", paddingRight: 12 };
  return (
    <div style={{ overflowX: "auto", maxHeight: 420, marginTop: 12 }}>
      <table aria-label={title} style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
        <thead>
          <tr>
            {["Date", "Entry", "Document", "Account"].map((h) => <th key={h} style={{ ...th, textAlign: "left" }}>{h}</th>)}
            <th style={th}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.jeNo}-${i}`}>
              <td style={left}>{fmtDate(l.date)}</td>
              <td style={left}>{l.jeNo}</td>
              <td style={{ ...left, whiteSpace: "normal" }}>{l.source}{l.notes ? <span style={{ color: C.muted }}> · {l.notes}</span> : null}</td>
              <td style={left}>{l.accountCode} · {l.accountName}</td>
              <td style={{ ...td, paddingRight: 12 }}>{fmtSenPlain(l.amountSen)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProfitAndLoss() {
  const [params] = useSearchParams();
  const view = viewOf(params.get("view"));
  const info = viewInfo(view);
  const period = useStatementPeriod();
  const { settings, months, latest, level, words: periodName } = period;
  /* Rental's, Cleaning's and Maintenance's figures from the records or from the ledger (chew, 22 Dec 2026: 照记录, 照总账):
     pnlRecords.ts. */
  const [basis, setBasis] = useState<Basis>("records");
  const recordsSide = recordsSideOf(view);
  const onRecords = recordsSide !== null && basis === "records";

  const subs = useSubDepartments();
  const plan = subs.data ? planFor(view, subs.data.subDepartments) : null;
  const reads: PnlQuery[] = settings.data && plan && !("missing" in plan) ? [plan.plus, ...plan.minus] : [];

  /* Rental from the records, by contract type (finance, 18 Dec 2026): the Unit report's figures, month by month, added up
     for the period; the ledger is read for the period alone (Rental's own lines, below Operator income). If the Unit
     report's figures cannot be had, the page says why and shows the ledger's ordinary Rental statement instead. */
  const split = view === "rental" && onRecords;
  const splitMonths = split && settings.data ? months : [];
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
  const columns = splitOn ? period.columns.slice(0, 1) : period.columns;

  /* Rental from the ledger, by contract type too (chew, 22 Dec 2026): the period's four columns, in one request. If the Unit
     report cannot say which unit is on which contract, the page says why and shows the statement without them. */
  const typesAsked = view === "rental" && !onRecords && reads.length > 0;
  const typesRead = useQuery({
    queryKey: ["conts-rental-ledger", columns[0]!.from, columns[0]!.to],
    queryFn: () => authedFetch<RentalLedger>(`/accounting/reports/rental-ledger?from=${columns[0]!.from}&to=${columns[0]!.to}`),
    enabled: typesAsked,
    staleTime: 30_000,
    retry: false,
  });
  const typesFailed = typesAsked && typesRead.isError;
  const typesOn = typesAsked && !typesFailed;

  /* A team from the records: what its work earns inside the company, one request per column, added to the team's own lines
     in the ledger. If it cannot be had, the page says why and shows the ledger alone. */
  const team = view === "cleaning" || view === "maintenance" ? TEAM_RECORDS[view] : null;
  const teamReads = useQueries({
    queries: (team && onRecords && reads.length > 0 ? columns : []).map((col) => ({
      queryKey: ["conts-pnl-records", view, col.from, col.to],
      queryFn: () => authedFetch<unknown>(`${team!.path}?from=${col.from}&to=${col.to}`),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const teamFailed = teamReads.find((r) => r.isError);
  const teamLoading = teamReads.some((r) => r.isLoading);
  const teamOn = team !== null && onRecords && !teamFailed;
  /* Cleaning's checks for the period (the old Cleaning P&L page's). */
  const checksRead = useQuery({
    queryKey: ["conts-cleaning-checks", columns[0]!.from, columns[0]!.to],
    queryFn: () => authedFetch<CleaningChecks>(`${CHECKS_PATH}?from=${columns[0]!.from}&to=${columns[0]!.to}`),
    enabled: view === "cleaning" && teamOn && reads.length > 0,
    staleTime: 60_000,
    retry: false,
  });

  /* One request per column and per P&L the view reads: the view's own, then each it is less. */
  const results = useQueries({
    queries: columns.flatMap((col) => reads.map((q) => ({
      queryKey: ["conts-pnl", col.from, col.to, q.department ?? "", q.subDepartment ?? ""],
      queryFn: () => authedFetch<PnlResponse>(`/accounting/reports/pnl?from=${col.from}&to=${col.to}${queryString(q)}`),
      staleTime: 30_000,
    }))),
  });
  const loading = subs.isLoading || settings.isLoading || results.some((r) => r.isLoading) || (splitOn && splitLoading) || (typesOn && typesRead.isLoading) || (teamOn && teamLoading);
  const failed = subs.isError || settings.isError || results.some((r) => r.isError);
  const ledgerColumns: Array<{ key: string; lines: FlatLine[] }> = columns.flatMap((col, i) => {
    const got = reads.map((_, j) => results[i * reads.length + j]?.data);
    if (got.length === 0 || got.some((d) => !d)) return [];
    const [own, ...less] = (got as PnlResponse[]).map(pnlLines);
    return [{ key: col.key, lines: lessLines(own!, less) }];
  });
  const teamRecords = new Map(columns.flatMap((col, i) => { const got = teamReads[i]?.data; return team && got !== undefined ? [[col.key, team.read(got)] as const] : []; }));
  const perColumn = !teamOn ? ledgerColumns : teamLoading ? [] : ledgerColumns.flatMap((c) => {
    const records = teamRecords.get(c.key);
    return records ? [{ key: c.key, lines: withRecordsIncome(c.lines, records.income) }] : [];
  });
  const own = perColumn.find((c) => c.key === columns[0]!.key);
  const splitData = splitOn && !splitLoading ? splitReads.map((r) => r.data).filter((d): d is RentalSplit => !!d) : [];
  const splitSum = own && splitData.length > 0 && splitData.length === splitMonths.length ? addSplits(splitData) : null;
  const types = typesOn ? typesRead.data : undefined;
  /* The period's own column first: it has every line the contract types' have. */
  const lines = splitOn ? (splitSum && own ? recordsLines(splitSum, own.lines) : [])
    : typesOn ? (types && own ? mergeColumns([own, ...typeLines(types), ...perColumn.filter((c) => c !== own)]) : [])
      : mergeColumns(perColumn);
  /* The profits as the design writes them: Gross profit, Net profit (the ledger prints them in capitals). */
  const NET_LABEL: Record<string, string> = { "net:gross": "Gross profit", "net:pbt": "Profit before tax", "net:net": "Net profit" };
  const shown = monthlyLinesAtLevel(lines, level).map((l) => (NET_LABEL[l.id] ? { ...l, label: NET_LABEL[l.id]! } : l));
  const tiles = splitOn ? (splitSum ? splitTilesOf(splitSum) : null) : own ? tilesOf(own.lines) : null;
  const tableColumns = splitOn ? splitColumns(periodName) : typesOn ? [...splitColumns(periodName, columns[0]!.key), ...columns.slice(1)] : columns;

  /* Beside the statement: Overall's departments, and what sets Rental's profit apart from the ledger's. */
  const parts = view === "overall" ? results[0]?.data?.departments : undefined;
  const byDepartment = parts && subs.data ? departmentRows(parts, subs.data.subDepartments) : null;
  const comparison = splitSum && own ? monthlyLinesAtLevel(ledgerComparison(splitSum, own.lines), level) : null;

  /* What finance should check beside a team's figures from the records: what they leave out, then Cleaning's own checks. */
  const periodRecords = teamOn ? teamRecords.get(columns[0]!.key) : undefined;
  const cleaningChecks = view === "cleaning" && periodRecords ? checksRead : null;
  const elsewhere = cleaningChecks?.data?.elsewhere.lines ?? [];
  const checks = periodRecords ? [...periodRecords.checks, ...(cleaningChecks?.data ? checkLines(cleaningChecks.data) : [])] : [];

  const partsNote = "From the ledger, as every page's Ledger figures. Rental, Cleaning and Maintenance open on Records, so their profit there is another figure: Rental's income, deductions and owners' part are the Unit report's, and the teams have what their work earns inside the company.";
  const notes: string[] = [
    ...(period.open ? [period.open] : []),
    ...(splitOn ? (splitSum ? recordsNotes(splitSum, months.length > 1) : []) : teamOn ? [team!.note, ...(periodRecords?.notes ?? [])] : team ? [team.ledgerNote] : [
      "From the ledger: a voucher counts in the department and team it is tagged to.",
      ...(view === "rental" ? ["The Cleaning and Maintenance teams' lines are on their own pages."] : []),
      ...(types ? typeNotes(types) : []),
      ...(view === "overall" || view === "renovation" ? ["Opening and closing stock come from the stock records, not from vouchers."] : []),
    ]),
  ];

  const basisName = recordsSide ? BASIS_LABEL[splitOn || teamOn ? "records" : "ledger"] : null;
  const fileBase = `pnl-${view}${basisName ? `-${basisName.toLowerCase()}` : ""}-${months[months.length - 1]!}-to-${latest}`;
  const sheet = (): ReportSheet => ({
    title: info.title,
    subtitle: `${periodName} · level ${level}`,
    meta: [{ label: "Period", value: periodName }, { label: "Department", value: info.label }, ...(basisName ? [{ label: "Figures from", value: basisName }] : [])],
    tables: [
      statementSheet(tableColumns, shown),
      ...(byDepartment ? [sideSheet("By department", byDepartment.columns, byDepartment.rows)] : []),
      ...(comparison ? [sideSheet("Compared with the ledger", [COMPARISON_COLUMN], comparison)] : []),
    ],
    notes: [
      ...(period.cut ? [period.cut] : []),
      ...(splitFailed ? ["The Unit report figures did not load: this is the ledger's ordinary Rental statement."] : []),
      ...(typesFailed ? ["The contract types did not load: this is Rental's statement without them."] : []),
      ...(teamFailed ? [`The ${team!.name} did not load: this is the ledger alone.`] : []),
      ...(byDepartment ? [partsNote] : []),
      ...checks,
      ...notes,
    ],
    fmt: fmtSenPlain,
  });
  const retry = () => { if (settings.isError) void settings.refetch(); void subs.refetch(); results.forEach((r) => { if (r.isError) void r.refetch(); }); };
  const retrySplit = () => splitReads.forEach((r) => { if (r.isError) void r.refetch(); });
  const retryTeam = () => teamReads.forEach((r) => { if (r.isError) void r.refetch(); });

  const { names, says } = TILES[splitOn ? "split" : "ledger"];
  const stats: Stat[] = tiles ? [
    { name: names[0], v: fmtSenPlain(tiles.profitSen), unit: "RM ", note: `${periodName} · ${info.label}`, dark: true },
    { name: names[1], v: fmtSenPlain(tiles.incomeSen), unit: "RM ", note: says[0] },
    { name: names[2], v: fmtSenPlain(tiles.costSen), unit: "RM ", note: says[1] },
    { name: names[3], v: tiles.marginPct === null ? "–" : `${tiles.marginPct.toFixed(1)}%`, unit: "", note: tiles.marginPct === null ? "No income in this period" : says[2] },
  ] : names.map((n, i) => ({ name: n, v: loading ? "…" : "–", unit: "", note: " ", dark: i === 0 }));

  return (
    /* The room below keeps Net profit's % clear of the back-to-top button. */
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink, paddingBottom: 72 }}>
      <StatementHead title="Profit and loss" name={viewName(view)} period={period}
        description={recordsSide && (splitOn || teamOn) ? recordsSide.description : info.description}
        file={shown.length === 0 ? null : { name: fileBase, sheet }}>
        {recordsSide && (
          <Choice label="Figures from" value={basis} onChange={setBasis}
            options={[{ id: "records", label: BASIS_LABEL.records, title: recordsSide.title }, { id: "ledger", label: BASIS_LABEL.ledger, title: LEDGER_TITLE }]} />
        )}
      </StatementHead>

      {plan && "missing" in plan ? (
        <p role="status" style={{ margin: 0, color: C.muted }}>
          The ledger has no {plan.missing === "cleaning" ? "Cleaning" : "Maintenance"} team yet. Add it under Rental in Ledger setup › Sub-departments, and tag its vouchers to it; its P&L shows here.
        </p>
      ) : (
        <>
          <StatTiles stats={stats} />

          {period.cut && <p role="note" style={{ margin: 0, color: C.muted, fontSize: 13 }}>{period.cut}</p>}
          {byDepartment && (
            <div>
              <SideTable title="By department" columns={byDepartment.columns} rows={byDepartment.rows.map((r) => (r.view ? { ...r, to: `/scm/pnl?view=${r.view}` } : r))} />
              <p style={{ margin: "8px 0 0", color: C.muted, fontSize: 12 }}>{partsNote}</p>
            </div>
          )}
          {splitFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The Unit report figures for {periodName} did not load ({splitFailed.error instanceof Error ? splitFailed.error.message : "no answer"}), so this is the ledger's ordinary Rental statement. <button type="button" onClick={retrySplit}>Retry</button>
            </div>
          )}
          {typesFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The contract types for {periodName} did not load ({typesRead.error instanceof Error ? typesRead.error.message : "no answer"}), so this is Rental's statement without them. <button type="button" onClick={() => void typesRead.refetch()}>Retry</button>
            </div>
          )}
          {teamFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The {team!.name} for {periodName} did not load ({teamFailed.error instanceof Error ? teamFailed.error.message : "no answer"}), so this is the ledger alone. <button type="button" onClick={retryTeam}>Retry</button>
            </div>
          )}
          {failed && (
            <div role="alert" style={{ color: C.bad }}>Part of the statement did not load. <button type="button" onClick={retry}>Retry</button></div>
          )}
          {loading && lines.length === 0 && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
          {lines.length > 0 && <StatementTable title={info.title} heading={`${info.label} P&L`} columns={tableColumns} lines={shown} pct />}
          {comparison && <SideTable title="Compared with the ledger" columns={[COMPARISON_COLUMN]} rows={comparison} />}
          {periodRecords && (
            <section aria-label="Checks" style={{ ...card, padding: "14px 18px 16px", fontSize: 13 }}>
              <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>Checks</h2>
              {checks.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc", display: "flex", flexDirection: "column", gap: 6 }}>{checks.map((c) => <li key={c}>{c}</li>)}</ul>}
              {cleaningChecks?.isLoading && <p style={{ margin: 0, color: C.muted }}>Loading…</p>}
              {cleaningChecks?.isError && <div role="alert" style={{ color: C.bad }}>The rest of the checks did not load. <button type="button" onClick={() => void cleaningChecks.refetch()}>Retry</button></div>}
              {checks.length === 0 && !cleaningChecks?.isLoading && !cleaningChecks?.isError && <p style={{ margin: 0, color: C.muted }}>Nothing to check for {periodName}.</p>}
              {elsewhere.length > 0 && <CheckedLines title="Cleaning costs under Rental (general)" lines={elsewhere} />}
            </section>
          )}
          <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
        </>
      )}
    </div>
  );
}
