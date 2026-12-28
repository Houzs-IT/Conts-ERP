// Conts only (not part of Houzs's code): Receipts and payments — /scm/receipts-and-payments?view=overall|rental|cleaning|
// maintenance|renovation|company (owner, 28 Dec 2026): what came into the bank and cash accounts, less what went out of them,
// in the Profit and loss page's format (statementParts.tsx). One request has the whole period with every department in it,
// so the department is picked on the page and the menu has one entry; receiptsAndPaymentsData.ts adds it up. A figure opens
// the entries behind it.
import { useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import { Modal } from "../vendor/scm/components/Modal";
import { monthlyLinesAtLevel, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { EntryDocument, EntryNumber } from "../pages/scm/bank-entry-doc";
import { C, Choice, SideTable, StatTiles, StatementHead, StatementTable, card, td, th, useStatementPeriod, type Stat, type StatementColumn } from "./statementParts";
import { PNL_VIEWS, sideSheet, viewInfo, viewName, viewOf, type PnlView } from "./profitAndLossData";
import { accountRows, closingOf, moneyLines, moneySheet, opensEntries, partRows, totalsOf, type MoneyEntry, type MoneyInOut } from "./receiptsAndPaymentsData";

const why = (e: unknown): string => (e instanceof Error ? e.message : "no answer");

/** The entries a figure is made of, oldest first, each with its own page a click away. */
function Entries({ view, line, column, onClose }: { view: PnlView; line: MonthlyLine; column: StatementColumn; onClose: () => void }) {
  const read = useQuery({
    queryKey: ["conts-money-entries", view, line.id, column.from, column.to],
    queryFn: () => authedFetch<{ entries: MoneyEntry[] }>(`/accounting/reports/money-in-out/entries?from=${column.from}&to=${column.to}&view=${view}&row=${encodeURIComponent(line.id)}`),
    staleTime: 30_000,
  });
  const entries = read.data?.entries;
  const title = `${line.label} · ${column.label.replace(/^Total /, "")}`;
  /* A heading's lines are on several accounts; an account's are all on its own. */
  const heads = ["Date", "Entry", "Document", "Who", "For", ...(line.kind === "row" ? [] : ["Account"])];
  const left: CSSProperties = { ...td, textAlign: "left", paddingRight: 12 };
  const wide: CSSProperties = { ...left, whiteSpace: "normal", minWidth: 180 };
  const strong: CSSProperties = { fontWeight: 700, background: C.shade };
  return (
    <Modal title={title} ariaLabel={title} onClose={onClose}>
      {read.isLoading && <p style={{ margin: 0, color: C.muted }}>Loading…</p>}
      {read.isError && <div role="alert" style={{ color: C.bad }}>The entries did not load ({why(read.error)}). <button type="button" onClick={() => void read.refetch()}>Retry</button></div>}
      {entries && (
        <div style={card}>
          <table aria-label={title} style={{ width: "100%", borderCollapse: "collapse", minWidth: 760, color: C.ink }}>
            <thead>
              <tr>
                {heads.map((h) => <th key={h} style={{ ...th, textAlign: "left" }}>{h}</th>)}
                <th style={th}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={`${e.jeNo}-${i}`}>
                  <td style={left}>{fmtDate(e.entryDate)}</td>
                  <td style={left}><EntryNumber entry={e} /></td>
                  <td style={left}><EntryDocument text={e.reference ?? "—"} entry={e} /></td>
                  <td style={wide}>{e.who}</td>
                  <td style={wide}>{e.note}</td>
                  {line.kind !== "row" && <td style={wide}>{e.account}</td>}
                  <td style={{ ...td, paddingRight: 12 }}>{fmtSenPlain(e.amountSen)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={heads.length} style={{ ...left, ...strong }}>{entries.length === 1 ? "1 entry" : `${entries.length} entries`}</td>
                <td style={{ ...td, ...strong, paddingRight: 12 }}>{fmtSenPlain(entries.reduce((s, e) => s + e.amountSen, 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function ReceiptsAndPayments() {
  const [params, setParams] = useSearchParams();
  const period = useStatementPeriod();
  const { settings, months, latest, level, columns, words } = period;
  const { from, to } = columns[0]!;
  const read = useQuery({
    queryKey: ["conts-money-in-out", from, to],
    queryFn: () => authedFetch<MoneyInOut>(`/accounting/reports/money-in-out?from=${from}&to=${to}`),
    enabled: settings.data !== undefined,
    staleTime: 30_000,
  });
  const d = read.data;
  /* A team the ledger does not have is no choice. */
  const views = PNL_VIEWS.filter((v) => v.id === "overall" || !d || d.parts.includes(v.id));
  const asked = viewOf(params.get("view"));
  const view = views.some((v) => v.id === asked) ? asked : "overall";
  const { label } = viewInfo(view);
  const title = `Receipts and payments · ${viewName(view)}`;
  const [picked, setPicked] = useState<{ line: MonthlyLine; column: StatementColumn } | null>(null);

  const lines = d ? moneyLines(d, view, columns) : [];
  const shown = monthlyLinesAtLevel(lines, level);
  const byDepartment = d && view === "overall" ? partRows(d) : null;
  const accounts = d && view === "overall" ? accountRows(d) : null;

  const notes = [
    ...(period.open ? [period.open] : []),
    "Money counts on the day it came into or left a bank or cash account, petty cash included; a move between the company's own accounts is neither a receipt nor a payment.",
    "A receipt or payment is in the department its lines are tagged to; one that pays a supplier's bill is in the bill's own, under what the bill was for.",
    ...(lines.some((l) => l.id === "out:suppliers") ? ["Payments brought in from AutoCount do not say which bill they paid, so they are under Suppliers, not split by cost."] : []),
    ...(d && view === "overall" && d.cardSen !== 0 ? [`Card and online payments of RM ${fmtSenPlain(d.cardSen)} had not reached the bank by the end of the period: they count when it receives them.`] : []),
  ];
  const sheet = (): ReportSheet => ({
    title,
    subtitle: `${words} · level ${level}`,
    meta: [{ label: "Period", value: words }, { label: "Department", value: label }],
    tables: [
      moneySheet(columns, shown),
      ...(byDepartment ? [sideSheet("By department", byDepartment.columns, byDepartment.rows)] : []),
      ...(accounts ? [sideSheet("Bank and cash accounts", accounts.columns, accounts.rows)] : []),
    ],
    notes: [...(period.cut ? [period.cut] : []), ...notes],
    fmt: fmtSenPlain,
  });

  const totals = d ? totalsOf(d, view) : null;
  const figure = (sen: number | undefined) => (sen === undefined ? { v: read.isError || settings.isError ? "–" : "…", unit: "" } : { v: fmtSenPlain(sen), unit: "RM " });
  const stats: Stat[] = [
    { name: "RECEIPTS LESS PAYMENTS", ...figure(totals?.netSen), note: `${words} · ${label}`, dark: true },
    { name: "RECEIPTS", ...figure(totals?.inSen), note: "Money that came in" },
    { name: "PAYMENTS", ...figure(totals?.outSen), note: "Money that went out" },
    view === "overall"
      ? { name: "BANK AND CASH AT THE END", ...figure(d && closingOf(d)), note: "Every account together" }
      : { name: "WITHOUT LOANS", ...figure(totals?.withoutLoansSen), note: "Receipts less payments, loans and related parties left out" },
  ];

  return (
    /* The room below keeps the last figure clear of the back-to-top button. */
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink, paddingBottom: 72 }}>
      <StatementHead title="Receipts and payments" name={viewName(view)} period={period}
        description="Money that came into the bank and cash accounts, less money that went out of them."
        file={d ? { name: `receipts-and-payments-${view}-${months[months.length - 1]!}-to-${latest}`, sheet } : null} />
      <div style={{ display: "flex" }}>
        <Choice label="Department" value={view} options={views.map((v) => ({ id: v.id, label: v.label }))} onChange={(v) => setParams({ view: v }, { replace: true })} />
      </div>
      <StatTiles stats={stats} />

      {period.cut && <p role="note" style={{ margin: 0, color: C.muted, fontSize: 13 }}>{period.cut}</p>}
      {(settings.isError || read.isError) && (
        <div role="alert" style={{ color: C.bad }}>
          Receipts and payments did not load ({why(settings.error ?? read.error)}). <button type="button" onClick={() => void (settings.isError ? settings.refetch() : read.refetch())}>Retry</button>
        </div>
      )}
      {byDepartment && <SideTable title="By department" columns={byDepartment.columns} rows={byDepartment.rows.map((r) => (r.view ? { ...r, to: `/scm/receipts-and-payments?view=${r.view}` } : r))} />}
      {(settings.isLoading || read.isLoading) && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
      {d && <StatementTable title={title} heading={label} columns={columns} lines={shown} opens={{ can: opensEntries, open: (line, column) => setPicked({ line, column }) }} />}
      {accounts && <SideTable title="Bank and cash accounts" columns={accounts.columns} rows={accounts.rows} />}
      <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
      {picked && <Entries view={view} line={picked.line} column={picked.column} onClose={() => setPicked(null)} />}
    </div>
  );
}
