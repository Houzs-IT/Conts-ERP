// Conts only (not part of Houzs's code): Receipts and payments — /scm/receipts-and-payments?view=overall|rental|cleaning|
// maintenance|renovation|company (owner, 28 Dec 2026): what came into the bank and cash accounts, less what went out of them,
// in the Profit and loss page's format (statementParts.tsx) with the subtotals of a cash flow: the gross profit, then what is
// left after the staff, before the directors, from operating and before the loans. One request has the whole period with every
// department in it, so the department is picked on the page and the menu has one entry; receiptsAndPaymentsData.ts adds it up.
// Rental has the categories and the columns of its Profit and loss (owner, 28 Dec 2026), and a request of its own; Renovation
// has a column for each of its two brands (owner, 29 Dec 2026).
// Every line opens where it is (owner, 28 Dec 2026, from a drawing): a heading to its accounts, an account to the buildings,
// customers, suppliers or projects its money goes by, a building to its units, and the last name to its entries, right under
// it. It opens on one month, compared with no other (owner, 28 Dec 2026); several months are a column each.
import { useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain } from "../vendor/shared/format";
import { folderOpen, foldsChildren, linesVisible } from "../vendor/scm/lib/report-layout";
import type { MonthColumn } from "../vendor/scm/lib/report-monthly";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { EntryDocument } from "../pages/scm/bank-entry-doc";
import { C, Choice, DepartmentRow, SideTable, StatTiles, StatementHead, StatementTable, useStatementPeriod, type NameClick, type Stat } from "./statementParts";
import { LEVELS, PNL_VIEWS, monthWords, sideSheet, viewInfo, viewName, viewOf, type PnlView } from "./profitAndLossData";
import { accountRows, closingOf, ledgerOf, moneyColumns, moneyLines, moneySheet, moneyTypeNotes, openRows, partRows, sidesOf, totalsOf, type MoneyEntry, type MoneyInOut, type MoneyLine } from "./receiptsAndPaymentsData";

const why = (e: unknown): string => (e instanceof Error ? e.message : "no answer");

/** The entries of the account a name is under: every name of it opens on the same read. */
const entriesOf = (view: PnlView, line: MoneyLine, { from, to }: MonthColumn) => {
  const row = line.name?.row.id ?? line.id;
  return {
    queryKey: ["conts-money-entries", view, row, from, to],
    queryFn: () => authedFetch<{ entries: MoneyEntry[] }>(`/accounting/reports/money-in-out/entries?from=${from}&to=${to}&view=${view}&row=${encodeURIComponent(row)}`),
    staleTime: 30_000,
  };
};

const cellOfLedger: CSSProperties = { padding: "3px 24px 3px 0", textAlign: "left", verticalAlign: "top", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
/* The two amounts stay in sight at the right where the rest is wider than the page, as on a phone. */
const SIDE_WIDTH = "min(96px, 21vw)";
const amountOfLedger = (side: "DR" | "CR"): CSSProperties =>
  ({ ...cellOfLedger, padding: "3px 0 3px 12px", textAlign: "right", minWidth: SIDE_WIDTH, position: "sticky", right: side === "CR" ? 0 : SIDE_WIDTH, background: C.surface });

/** What a name's figure is made of, oldest first, as its account's ledger has it, each document a click away. */
function Ledger({ view, line, period, words }: { view: PnlView; line: MoneyLine; period: MonthColumn; words: string }) {
  const read = useQuery(entriesOf(view, line, period));
  if (read.isError) return <div role="alert" style={{ color: C.bad, fontSize: 13 }}>The entries did not load ({why(read.error)}). <button type="button" onClick={() => void read.refetch()}>Retry</button></div>;
  if (!read.data) return <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>Loading…</p>;
  const { said, own } = ledgerOf(line, read.data.entries);
  if (own.length === 0) return <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>Nothing in {words}.</p>;
  const sides = own.map((e) => sidesOf(e.amountSen));
  const head: CSSProperties = { color: C.muted, fontWeight: 500 };
  const amounts = ({ debitSen, creditSen }: { debitSen: number; creditSen: number }, style?: CSSProperties) =>
    ([["DR", debitSen], ["CR", creditSen]] as const).map(([side, sen]) => <td key={side} style={{ ...amountOfLedger(side), ...style }}>{sen === 0 ? "" : fmtSenPlain(sen)}</td>);
  const total: CSSProperties = { borderTop: `1px solid ${C.rule}`, color: C.muted };
  return (
    <table aria-label={[line.name?.row.label, ...(line.name?.path ?? []), words].join(" · ")} style={{ width: "min(100%, 1040px)", borderCollapse: "collapse", fontSize: 12, color: C.ink }}>
      <thead>
        <tr>
          {said.map((c) => <th key={c.head} style={{ ...cellOfLedger, ...head }}>{c.head}</th>)}
          {(["DR", "CR"] as const).map((side) => <th key={side} style={{ ...amountOfLedger(side), ...head }}>{side}</th>)}
        </tr>
      </thead>
      <tbody>
        {own.map((e, i) => (
          <tr key={`${e.jeNo}-${i}`}>
            {said.map((c) => (
              <td key={c.head} style={c.spare ? { ...cellOfLedger, whiteSpace: "normal", minWidth: c.head === "Description" ? 140 : 0 } : cellOfLedger}>
                {c.head === "Ref" ? <EntryDocument text={c.of(e)!} entry={e} /> : c.of(e)}
              </td>
            ))}
            {amounts(sides[i]!)}
          </tr>
        ))}
        <tr>
          <td colSpan={said.length} style={{ ...cellOfLedger, ...total }}>{own.length === 1 ? "1 entry" : `${own.length} entries`}</td>
          {amounts({ debitSen: sides.reduce((s, a) => s + a.debitSen, 0), creditSen: sides.reduce((s, a) => s + a.creditSen, 0) }, total)}
        </tr>
      </tbody>
    </table>
  );
}

export function ReceiptsAndPayments() {
  const [params] = useSearchParams();
  const period = useStatementPeriod();
  const { settings, months, latest, level, setLevel, columns, words } = period;
  const whole = columns[0]!;
  const { from, to } = whole;
  const asked = viewOf(params.get("view"));
  const read = useQuery({
    queryKey: ["conts-money-in-out", from, to, asked === "rental"],
    queryFn: () => authedFetch<MoneyInOut>(`/accounting/reports/money-in-out?from=${from}&to=${to}${asked === "rental" ? "&view=rental" : ""}`),
    enabled: settings.data !== undefined,
    staleTime: 30_000,
  });
  const d = read.data;
  /* A team the ledger does not have is no choice. */
  const views = PNL_VIEWS.filter((v) => v.id === "overall" || !d || d.parts.includes(v.id));
  const view = views.some((v) => v.id === asked) ? asked : "overall";
  const { label } = viewInfo(view);
  const title = `Receipts and payments · ${viewName(view)}`;
  const client = useQueryClient();
  /* What is open besides the level: every name, and what was clicked since. A level, or Detail, starts afresh. */
  const [folds, setFolds] = useState<{ every: boolean; clicked: Record<string, boolean> }>({ every: false, clicked: {} });
  const showLevel = (to: number, every = false): void => { setLevel(to); setFolds({ every, clicked: {} }); };

  const shownColumns = d ? moneyColumns(d, view, columns) : [];
  const lines = d ? moneyLines(d, view, shownColumns) : [];
  const open = openRows(lines, folds.every, folds.clicked);
  const shown = linesVisible(lines, level, open);
  /* A running total stands above the next group, which is no part of it. */
  const folders = new Set(lines.filter((l, i) => l.depth > 0 && foldsChildren(lines, i)).map((l) => l.id));
  /* A name with no other under it opens to its entries, and only when it is clicked itself. */
  const showsEntries = (l: MoneyLine): boolean => l.name !== undefined && !folders.has(l.id) && folds.clicked[l.id] === true;
  const onName = (l: MoneyLine): NameClick | null => {
    if (!folders.has(l.id) && !l.name) return null;
    const isOpen = folders.has(l.id) ? folderOpen(l, level, open) : showsEntries(l);
    return { open: isOpen, act: () => setFolds((f) => ({ ...f, clicked: { ...f.clicked, [l.id]: !isOpen } })) };
  };
  const byDepartment = d && view === "overall" ? partRows(d, whole) : null;
  const accounts = d && view === "overall" ? accountRows(d, whole) : null;

  const notes = [
    ...(period.open ? [period.open] : []),
    "Money counts on the day it came into or left a bank or cash account, petty cash included; a move between the company's own accounts is neither a receipt nor a payment.",
    "A receipt or payment is in the department its lines are tagged to; one that pays a supplier's bill is in the bill's own, under what the bill was for.",
    "Salaries, EPF, SOCSO, EIS, PCB, SKBBK and HRDF paid are under the accounts and departments of the last month-end salary journal before the payment, in the same proportions.",
    "Money sent to Dream Crafter, less what it sent back, is its salaries up to what that journal has for them; more than that is with the loans and related parties.",
    ...(view === "rental" ? [
      "The categories are those of Rental's Profit and loss, with money received and paid in place of what was earned and owed, so its totals are not the same as there.",
      "Additional deductions and Misc are not here: they are charges, not payments. The cleaning is on the page of the Cleaning team, which pays it. The rent of a unit we only manage is in Income, and what was passed on to its owner in Owners' part.",
      ...(d && d.untyped === null ? moneyTypeNotes(d, whole) : []),
    ] : ["Gross profit and the totals under it count money received and paid, not what was billed, so they are not the Profit and loss's."]),
    ...(view === "renovation" ? ["Each line counts for the brand of the team it is tagged to. A customer's or a supplier's line with no team goes by its project, else by the customer's account, AutoCount's project on the bill or the unit. Any other line with no team is Dream Crafter's, as on the Profit and loss."] : []),
    ...(d && d.autocount.length > 0 ? [`AutoCount's payments to suppliers (to ${monthWords(d.autocount.at(-1)!)}) do not say which bill they paid. Each is under what the supplier's bill of the same amount was for, or, where none has it, what the supplier's bills are for.`] : []),
    ...(d && view === "overall" && d.cardSen !== 0 ? [`Card and online payments of RM ${fmtSenPlain(d.cardSen)} had not reached the bank by the end of the period: they count when it receives them.`] : []),
  ];
  const sheet = (): ReportSheet => ({
    title,
    subtitle: `${words} · level ${level}`,
    meta: [{ label: "Period", value: words }, { label: "Department", value: label }],
    tables: [
      moneySheet(shownColumns, shown, (l) => (showsEntries(l) ? client.getQueryData<{ entries: MoneyEntry[] }>(entriesOf(view, l, whole).queryKey)?.entries ?? [] : [])),
      ...(byDepartment ? [sideSheet("By department", byDepartment.columns, byDepartment.rows)] : []),
      ...(accounts ? [sideSheet("Bank and cash accounts", accounts.columns, accounts.rows)] : []),
    ],
    notes: [...(period.cut ? [period.cut] : []), ...(d?.untyped ? ["The contract types did not load: this is Rental's statement without them."] : []), ...notes],
    fmt: fmtSenPlain,
  });

  const totals = d ? totalsOf(d, view, whole) : null;
  const figure = (sen: number | undefined) => (sen === undefined ? { v: read.isError || settings.isError ? "–" : "…", unit: "" } : { v: fmtSenPlain(sen), unit: "RM " });
  const stats: Stat[] = [
    { name: "RECEIPTS LESS PAYMENTS", ...figure(totals?.netSen), note: `${words} · ${label}`, dark: true },
    { name: "RECEIPTS", ...figure(totals?.inSen), note: "Money that came in" },
    { name: "PAYMENTS", ...figure(totals?.outSen), note: "Money that went out" },
    view === "overall"
      ? { name: "BANK AND CASH AT THE END", ...figure(d && closingOf(d, whole)), note: "Every account together" }
      : { name: "BEFORE LOANS", ...figure(totals?.beforeLoansSen), note: "Receipts less payments, loans and related parties left out" },
  ];

  return (
    /* The room below keeps the last figure clear of the back-to-top button. */
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink, paddingBottom: 72 }}>
      <StatementHead title="Receipts and payments" name={viewName(view)} period={{ ...period, setLevel: showLevel }}
        description="Money that came into the bank and cash accounts, less money that went out of them."
        file={d ? { name: `receipts-and-payments-${view}-${months[months.length - 1]!}-to-${latest}`, sheet } : null} />
      <DepartmentRow view={view} views={views} />
      <StatTiles stats={stats} />

      {period.cut && <p role="note" style={{ margin: 0, color: C.muted, fontSize: 13 }}>{period.cut}</p>}
      {(settings.isError || read.isError) && (
        <div role="alert" style={{ color: C.bad }}>
          Receipts and payments did not load ({why(settings.error ?? read.error)}). <button type="button" onClick={() => void (settings.isError ? settings.refetch() : read.refetch())}>Retry</button>
        </div>
      )}
      {d?.untyped && (
        <div role="alert" style={{ color: C.bad }}>
          The contract types for {words} did not load ({d.untyped}), so this is Rental's statement without them. <button type="button" onClick={() => void read.refetch()}>Retry</button>
        </div>
      )}
      {byDepartment && <SideTable title="By department" columns={byDepartment.columns} rows={byDepartment.rows.map((r) => (r.view ? { ...r, to: `/scm/receipts-and-payments?view=${r.view}` } : r))} />}
      {(settings.isLoading || read.isLoading) && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
      {d && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "8px 20px" }}>
            <span style={{ fontSize: 13, color: C.muted }}>Click a line to open it, down to the entries behind it.</span>
            <Choice label="Detail" value={folds.every ? "names" : "accounts"} options={[{ id: "accounts", label: "Accounts" }, { id: "names", label: "Every name" }]}
              onChange={(v) => showLevel(v === "names" ? LEVELS.at(-1)! : level, v === "names")} />
          </div>
          <StatementTable title={title} heading={label} columns={shownColumns} lines={shown} pinHead layered names={onName}
            under={(l) => (showsEntries(l) ? <Ledger view={view} line={l} period={whole} words={words} /> : null)} />
        </div>
      )}
      {accounts && <SideTable title="Bank and cash accounts" columns={accounts.columns} rows={accounts.rows} />}
      <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
    </div>
  );
}
