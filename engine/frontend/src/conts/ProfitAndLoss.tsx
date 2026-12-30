// Conts only (not part of Houzs's code): Profit and loss by department — /scm/pnl?view=overall|rental|cleaning|
// maintenance|renovation|company (finance, 18 Dec 2026; the design approved on the P&L canvas). Property OS has one entry
// for it, under Finance › Reports; the view is picked on top of the page (owner, 29 Dec 2026). What each view reads, and why
// Rental is worked out as Rental less its two teams: profitAndLossData.ts.
//
// The page, in the parts every statement page has (statementParts.tsx): the period, the level and Excel / PDF; four figures
// for the period (gross profit, income, cost of sales, gross margin); on Overall, each department's totals; then the
// statement; on Rental, what sets its profit apart from the ledger's. Rental, Cleaning, Maintenance (owner, 22 Dec 2026) and
// Renovation (29 Dec 2026) have a switch: from the records, which they open on, or from the ledger (pnlRecords.ts); from the
// records, a team's page ends with what finance should check, and Renovation's is drawn by RenoPerformance.tsx. Every other
// column is the ledger's own P&L for its period, so it never argues with the General Ledger.
import { useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain, fmtDate } from "../vendor/shared/format";
import { mergeColumns, pnlLines } from "../vendor/scm/lib/report-monthly";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { useSubDepartments } from "./subDepartmentQueries";
import { C, ChecksCard, Choice, DepartmentRow, SideTable, StatTiles, StatementHead, StatementTable, profitStats, td, th, useStatementPeriod } from "./statementParts";
import { CHECKS_PATH, LEDGER_TITLE, TEAM_RECORDS, checkLines, recordsSideOf, withRecordsIncome, type Basis, type CheckedLine, type CleaningChecks } from "./pnlRecords";
import { ledgerPnl, useRenoPerformance, useTheContsPnl, type PnlResponse } from "./pnlQueries";
import { actualLines, brandColumns } from "./pnlReno";
import { CostSharesButton, PerformanceMissing, RenoPerformance } from "./RenoPerformance";
import {
  COMPARISON_COLUMN, addSplits, ledgerComparison, recordsLines, recordsNotes, splitColumns, splitTilesOf, typeLines, typeNotes,
  type RentalLedger, type RentalSplit,
} from "./pnlRental";
import { PCT_NOTE, departmentRows, lessLines, linesAtLevel, planFor, sideSheet, statementSheet, tilesOf, viewInfo, viewName, viewOf, type PnlQuery } from "./profitAndLossData";
import { userErrorText } from "../lib/error-sentences";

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
  /* A department's figures from the records or from the ledger (owner, 22 Dec 2026: 照记录, 照总账): pnlRecords.ts. */
  const [basis, setBasis] = useState<Basis>("records");
  const recordsSide = recordsSideOf(view);
  const onRecords = recordsSide !== null && basis === "records";

  /* Renovation from the records is Performance, a page of its own (RenoPerformance.tsx). Where it has no figures, this one
     says why and shows the ledger's, Actual. */
  const performance = useRenoPerformance(view === "renovation" && onRecords, period);
  const onPerformance = performance.state === "loading" || performance.state === "ready";

  const subs = useSubDepartments();
  const plan = subs.data ? planFor(view, subs.data.subDepartments) : null;
  const reads: PnlQuery[] = settings.data && plan && !("missing" in plan) && !onPerformance ? [plan.plus, ...plan.minus] : [];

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
    queries: columns.flatMap((col) => reads.map((q) => ledgerPnl(col, q))),
  });

  /* Renovation from the ledger, by brand (owner, 29 Dec 2026), in every month too (30 Dec 2026): in each column, The Conts
     team's P&L beside the whole. If one cannot be had, the page says why and shows the statement without the brands. */
  const theConts = view === "renovation" && reads.length > 0 ? subs.data?.subDepartments.find((s) => s.fixedKey === "theconts") : undefined;
  const brandReads = useTheContsPnl(theConts?.id, columns, results);
  const brandsFailed = brandReads.find((r) => r.isError);
  const brandsOn = theConts !== undefined && !brandsFailed;

  const loading = subs.isLoading || settings.isLoading || results.some((r) => r.isLoading) || (splitOn && splitLoading) || (typesOn && typesRead.isLoading) || (brandsOn && brandReads.some((r) => r.isPending)) || (teamOn && teamLoading);
  const failed = subs.isError || settings.isError || results.some((r) => r.isError);
  const ledgerColumns = columns.flatMap((col, i) => {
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
  /* A period's own column goes before the contract types' or the brands': it has every line theirs have. */
  const byType = types && own ? [own, ...typeLines(types), ...perColumn.filter((c) => c !== own)] : [];
  const byBrand = brandsOn ? perColumn.flatMap((c) => {
    const theirs = brandReads[columns.findIndex((col) => col.key === c.key)]?.data;
    return theirs ? actualLines({ key: c.key, supply: c.lines, theConts: pnlLines(theirs) }) : [];
  }) : [];
  const lines = splitOn ? (splitSum && own ? recordsLines(splitSum, own.lines) : []) : mergeColumns(typesOn ? byType : brandsOn ? byBrand : perColumn);
  const shown = linesAtLevel(lines, level);
  const tiles = splitOn ? (splitSum ? splitTilesOf(splitSum) : null) : own ? tilesOf(own.lines) : null;
  const tableColumns = splitOn ? splitColumns(periodName) : typesOn ? [...splitColumns(periodName, columns[0]!.key), ...columns.slice(1)] : brandsOn ? brandColumns(columns) : columns;

  /* Beside the statement: Overall's departments, and what sets Rental's profit apart from the ledger's. */
  const parts = view === "overall" ? results[0]?.data?.departments : undefined;
  const byDepartment = parts && subs.data ? departmentRows(parts, subs.data.subDepartments) : null;
  const comparison = splitSum && own ? linesAtLevel(ledgerComparison(splitSum, own.lines), level) : null;

  /* What finance should check beside a team's figures from the records: what they leave out, then Cleaning's own checks. */
  const periodRecords = teamOn ? teamRecords.get(columns[0]!.key) : undefined;
  const cleaningChecks = view === "cleaning" && periodRecords ? checksRead : null;
  const elsewhere = cleaningChecks?.data?.elsewhere.lines ?? [];
  const checks = periodRecords ? [...periodRecords.checks, ...(cleaningChecks?.data ? checkLines(cleaningChecks.data) : [])] : [];

  const partsNote = "From the ledger, as every page's Ledger figures. Rental, Cleaning and Maintenance open on Records, so their profit there is another figure: Rental's income, deductions and owners' part are the Unit report's, and the teams have what their work earns inside the company. Renovation opens on Performance, the orders signed and what they are expected to cost; its figures here are Actual's.";
  const notes: string[] = [
    ...(period.open ? [period.open] : []),
    ...(tiles && tiles.marginPct !== null ? [PCT_NOTE] : []),
    ...(splitOn ? (splitSum ? recordsNotes(splitSum, months.length > 1) : []) : teamOn ? [team!.note, ...(periodRecords?.notes ?? [])] : team ? [team.ledgerNote] : [
      "From the ledger: a voucher counts in the department and team it is tagged to.",
      ...(view === "rental" ? ["The Cleaning and Maintenance teams' lines are on their own pages."] : []),
      ...(types ? typeNotes(types) : []),
      ...(brandsOn ? ["The Conts has the lines tagged to its team; Dream Crafter has every other line of Renovation, and the stock."] : []),
      ...(view === "overall" || view === "renovation" ? ["Opening and closing stock come from the stock records, not from vouchers."] : []),
    ]),
  ];

  const basisName = recordsSide ? recordsSide.labels[splitOn || teamOn ? "records" : "ledger"] : null;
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
      ...(brandsFailed ? ["The brands did not load: this is Renovation's statement without them."] : []),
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
  const retryBrands = () => brandReads.forEach((r) => { if (r.isError) void r.refetch(); });

  const stats = profitStats(tiles, TILES[splitOn ? "split" : "ledger"], `${periodName} · ${info.label}`, loading);
  const switches = recordsSide && (
    <>
      <Choice label="Figures from" value={basis} onChange={setBasis}
        options={[{ id: "records", label: recordsSide.labels.records, title: recordsSide.title }, { id: "ledger", label: recordsSide.labels.ledger, title: LEDGER_TITLE }]} />
      {(performance.state === "none" || performance.state === "ready") && <CostSharesButton rates={performance.answer.rates} month={latest} />}
    </>
  );
  if (onPerformance) return <RenoPerformance read={performance} period={period}>{switches}</RenoPerformance>;

  return (
    /* The room below keeps Net profit's % clear of the back-to-top button. */
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink, paddingBottom: 72 }}>
      <StatementHead title="Profit and loss" name={viewName(view)} period={period}
        description={recordsSide && (splitOn || teamOn) ? recordsSide.description : info.description}
        file={shown.length === 0 ? null : { name: fileBase, sheet }}>
        {switches}
      </StatementHead>
      <DepartmentRow view={view} />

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
              The Unit report figures for {periodName} did not load ({userErrorText(splitFailed.error, "no answer")}), so this is the ledger's ordinary Rental statement. <button type="button" onClick={retrySplit}>Retry</button>
            </div>
          )}
          {typesFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The contract types for {periodName} did not load ({userErrorText(typesRead.error, "no answer")}), so this is Rental's statement without them. <button type="button" onClick={() => void typesRead.refetch()}>Retry</button>
            </div>
          )}
          {brandsFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The brands for {periodName} did not load ({userErrorText(brandsFailed.error, "no answer")}), so this is Renovation's statement without them. <button type="button" onClick={retryBrands}>Retry</button>
            </div>
          )}
          {teamFailed && (
            <div role="alert" style={{ color: C.bad }}>
              The {team!.name} for {periodName} did not load ({userErrorText(teamFailed.error, "no answer")}), so this is the ledger alone. <button type="button" onClick={retryTeam}>Retry</button>
            </div>
          )}
          <PerformanceMissing read={performance} words={periodName} />
          {failed && (
            <div role="alert" style={{ color: C.bad }}>Part of the statement did not load. <button type="button" onClick={retry}>Retry</button></div>
          )}
          {loading && lines.length === 0 && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
          {lines.length > 0 && <StatementTable title={info.title} heading={`${info.label} P&L`} columns={tableColumns} lines={shown} pct />}
          {comparison && <SideTable title="Compared with the ledger" columns={[COMPARISON_COLUMN]} rows={comparison} />}
          {periodRecords && (
            <ChecksCard checks={checks}>
              {cleaningChecks?.isLoading && <p style={{ margin: 0, color: C.muted }}>Loading…</p>}
              {cleaningChecks?.isError && <div role="alert" style={{ color: C.bad }}>The rest of the checks did not load. <button type="button" onClick={() => void cleaningChecks.refetch()}>Retry</button></div>}
              {checks.length === 0 && !cleaningChecks?.isLoading && !cleaningChecks?.isError && <p style={{ margin: 0, color: C.muted }}>Nothing to check for {periodName}.</p>}
              {elsewhere.length > 0 && <CheckedLines title="Cleaning costs under Rental (general)" lines={elsewhere} />}
            </ChecksCard>
          )}
          <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
        </>
      )}
    </div>
  );
}
