// Conts only (not part of Houzs's code): Receipts and payments — /scm/receipts-and-payments?view=overall|rental|cleaning|
// maintenance|renovation|company (owner, 28 Dec 2026): what came into the bank and cash accounts, less what went out of them,
// in the Profit and loss page's format (statementParts.tsx). One request has the whole period with every department in it,
// so the department is picked on the page and the menu has one entry; receiptsAndPaymentsData.ts adds it up. Every line opens
// (owner, 28 Dec 2026): a heading to its accounts, an account to the names its money goes by, a supplier to the units or
// projects it was paid for, and the last name, or any figure, to the entries behind it.
import { useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import { Modal } from "../vendor/scm/components/Modal";
import { folderOpen, foldsChildren, linesVisible } from "../vendor/scm/lib/report-layout";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { EntryDocument, EntryNumber } from "../pages/scm/bank-entry-doc";
import { C, Choice, SideTable, StatTiles, StatementHead, StatementTable, card, td, th, useStatementPeriod, type NameClick, type Stat, type StatementColumn } from "./statementParts";
import { LEVELS, PNL_VIEWS, sideSheet, viewInfo, viewName, viewOf, type PnlView } from "./profitAndLossData";
import { accountRows, closingOf, moneyLines, moneySheet, openRows, opensEntries, partRows, totalsOf, type MoneyEntry, type MoneyInOut, type MoneyLine } from "./receiptsAndPaymentsData";

const why = (e: unknown): string => (e instanceof Error ? e.message : "no answer");

/** What the window says of an entry before its amount. `words`: may run over several lines. */
const ENTRY_COLUMNS: ReadonlyArray<{ head: string; show: (e: MoneyEntry) => ReactNode; words?: boolean }> = [
  { head: "Date", show: (e) => fmtDate(e.entryDate) },
  { head: "Entry", show: (e) => <EntryNumber entry={e} /> },
  { head: "Document", show: (e) => <EntryDocument text={e.reference ?? "—"} entry={e} /> },
  { head: "Who", show: (e) => e.who, words: true },
  { head: "Unit or project", show: (e) => e.place, words: true },
  { head: "For", show: (e) => e.note, words: true },
  { head: "Account", show: (e) => e.account, words: true },
];

/** The entries a figure is made of, oldest first, each with its own page a click away. */
function Entries({ view, line, column, onClose }: { view: PnlView; line: MoneyLine; column: StatementColumn; onClose: () => void }) {
  /* A name is read with the others of its account, so the next one opens at once. */
  const row = line.name?.row.id ?? line.id;
  const path = line.name?.path ?? [];
  const read = useQuery({
    queryKey: ["conts-money-entries", view, row, column.from, column.to],
    queryFn: () => authedFetch<{ entries: MoneyEntry[] }>(`/accounting/reports/money-in-out/entries?from=${column.from}&to=${column.to}&view=${view}&row=${encodeURIComponent(row)}`),
    staleTime: 30_000,
  });
  const entries = read.data?.entries.filter((e) => path.every((name, i) => e.names[i] === name));
  const title = [line.name?.row.label ?? line.label, ...path, column.label.replace(/^Total /, "")].join(" · ");
  /* A column nothing is in is left out, and so is the account when all of them are on the one in the title. */
  const columns = ENTRY_COLUMNS.filter((c) => (c.head === "Account" ? line.kind !== "row" : entries?.some((e) => c.show(e))));
  const left: CSSProperties = { ...td, textAlign: "left", paddingRight: 12 };
  /* The amounts stay in sight when the rest is wider than the window. */
  const amount: CSSProperties = { ...td, paddingRight: 12, position: "sticky", right: 0, background: C.surface };
  const strong: CSSProperties = { fontWeight: 700, background: C.shade };
  return (
    <Modal title={title} ariaLabel={title} width="min(1320px, 100%)" onClose={onClose}>
      {read.isLoading && <p style={{ margin: 0, color: C.muted }}>Loading…</p>}
      {read.isError && <div role="alert" style={{ color: C.bad }}>The entries did not load ({why(read.error)}). <button type="button" onClick={() => void read.refetch()}>Retry</button></div>}
      {entries && (
        <div style={card}>
          <table aria-label={title} style={{ width: "100%", borderCollapse: "collapse", color: C.ink }}>
            <thead>
              <tr>
                {columns.map((c) => <th key={c.head} style={{ ...th, textAlign: "left" }}>{c.head}</th>)}
                <th style={{ ...th, position: "sticky", right: 0, background: C.surface }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={`${e.jeNo}-${i}`}>
                  {columns.map((c) => <td key={c.head} style={c.words ? { ...left, whiteSpace: "normal", minWidth: 140 } : left}>{c.show(e)}</td>)}
                  <td style={amount}>{fmtSenPlain(e.amountSen)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={columns.length} style={{ ...left, ...strong }}>{entries.length === 1 ? "1 entry" : `${entries.length} entries`}</td>
                <td style={{ ...amount, ...strong }}>{fmtSenPlain(entries.reduce((s, e) => s + e.amountSen, 0))}</td>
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
  const { settings, months, latest, level, setLevel, columns, words } = period;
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
  const [picked, setPicked] = useState<{ line: MoneyLine; column: StatementColumn } | null>(null);
  /* What is open besides the level: every account, and what was clicked since. A level, or Detail, starts afresh. */
  const [folds, setFolds] = useState<{ every: boolean; clicked: Record<string, boolean> }>({ every: false, clicked: {} });
  const showLevel = (to: number, every = false): void => { setLevel(to); setFolds({ every, clicked: {} }); };

  const lines = d ? moneyLines(d, view, columns) : [];
  const open = openRows(lines, folds.every, folds.clicked);
  const shown = linesVisible(lines, level, open);
  const folders = new Set(lines.filter((_, i) => foldsChildren(lines, i)).map((l) => l.id));
  const onName = (l: MoneyLine): NameClick | null => {
    if (!opensEntries(l)) return null;
    if (!folders.has(l.id)) return { open: null, act: () => setPicked({ line: l, column: columns[0]! }) };
    const isOpen = folderOpen(l, level, open);
    return { open: isOpen, act: () => setFolds((f) => ({ ...f, clicked: { ...f.clicked, [l.id]: !isOpen } })) };
  };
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
      <StatementHead title="Receipts and payments" name={viewName(view)} period={{ ...period, setLevel: showLevel }}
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
      {d && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "8px 20px" }}>
            <span style={{ fontSize: 13, color: C.muted }}>Click a line to open it. Click a figure to see the entries behind it.</span>
            <Choice label="Detail" value={folds.every ? "names" : "accounts"} options={[{ id: "accounts", label: "Accounts" }, { id: "names", label: "Every name" }]}
              onChange={(v) => showLevel(v === "names" ? LEVELS.at(-1)! : level, v === "names")} />
          </div>
          <StatementTable title={title} heading={label} columns={columns} lines={shown} pinHead names={onName} opens={{ can: opensEntries, open: (line, column) => setPicked({ line, column }) }} />
        </div>
      )}
      {accounts && <SideTable title="Bank and cash accounts" columns={accounts.columns} rows={accounts.rows} />}
      <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
      {picked && <Entries view={view} line={picked.line} column={picked.column} onClose={() => setPicked(null)} />}
    </div>
  );
}
