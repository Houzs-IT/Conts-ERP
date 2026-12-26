// Conts only (not part of Houzs's code): Renovation projects — /scm/reno-projects (finance, chew 23 Oct 2026; SOP
// 4.2.3; plan 2026-10-31-renovation-completion-dashboard.md Task 7). One row per live renovation contract as at a
// date: the work (completion %, earned), the money, the cost and the margins, with the alerts in words. The money
// stands under three merged headers, Invoice, Cost and Margin (owner, 21 Dec 2026). Management only: the books follow
// the invoices; completion revenue is never posted.
import { oneOf, useListMemory } from "../hooks/useListMemory";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/Layout";
import { DataTable, type Column } from "../components/DataTable";
import { DateField } from "../vendor/scm/components/DateField";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { TabStrip } from "../components/TabStrip";
import { Button } from "../components/Button";
import { useAuth } from "../auth/AuthContext";
import { useProjectLimit } from "./projectLimitQueries";
import { alertsOf, completionShown, costLeftSen, expectedGpSen, gpToDateSen, kpisOf, useRenoProjects, type RenoProjectRow } from "./renoProjectsQueries";
import { AlertSettingsPanel, CostChanges, ExpectedCostDialog, NeedsReview } from "./RenoCostReview";
import { RenoCloseOut } from "./RenoCloseOut";
import { CHANGE_KEY, useCostAlerts } from "./renoCostReviewQueries";
import { STAGE_LABEL as RENO_STAGE_LABEL } from "../vendor/shared/renovation-stages";
import { humaniseStatusKey, statusLabel } from "../vendor/scm/lib/status-pill";
import { fmtDate } from "../vendor/shared/format";

const statusWord = (r: { stage: string | null; status: string }): string =>
  (r.stage ? (RENO_STAGE_LABEL as Readonly<Record<string, string | undefined>>)[r.stage] ?? humaniseStatusKey(r.stage) : statusLabel("so", r.status));

type Tab = "projects" | "review" | "changes" | "closeout";

const BAD = "var(--c-error, #b3261e)";
const GOOD = "var(--c-success, #2F5D4F)";
const MUTED = "var(--fg-muted)";
const today = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
const rm = (sen: number): string => {
  const s = new Intl.NumberFormat("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(sen) / 100);
  return sen < 0 ? `(${s})` : s;
};
const pct = (bp: number | null): string => (bp == null ? "—" : `${(bp / 100).toFixed(1)}%`);
const days = (d: number | null): string => (d == null ? "—" : `${d}`);
const num: React.CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** An amount that can go below zero: in brackets and red there, "—" when there is none. */
function Amount({ sen }: { sen: number | null }) {
  return <span style={{ ...num, color: (sen ?? 0) < 0 ? BAD : undefined }}>{sen == null ? "—" : rm(sen)}</span>;
}

/** The project's limit left, read per row from the project limit route (SOP 3.4). */
function LimitLeft({ projectId }: { projectId: number | null }) {
  const q = useProjectLimit(projectId);
  if (projectId == null) return <>—</>;
  if (q.isLoading) return <span style={{ color: MUTED }}>…</span>;
  if (!q.data) return <>—</>;
  return <Amount sen={q.data.leftSen} />;
}

const money = (key: keyof RenoProjectRow, label: string, defaultHidden = false): Column<RenoProjectRow> => ({
  key, label, align: "right", defaultHidden,
  render: (r) => <span style={num}>{rm(Number(r[key]))}</span>, getValue: (r) => Number(r[key]),
  exportValue: (r) => Number(r[key]) / 100, exportFormat: "money",
});
/** An amount worked out from two others on the row. "—" when there is none, sorted below every amount as the percentages are. */
const workedOut = (key: string, label: string, description: string, sen: (r: RenoProjectRow) => number | null): Column<RenoProjectRow> => ({
  key, label, description, align: "right",
  render: (r) => <Amount sen={sen(r)} />, getValue: sen, sortValue: (r) => sen(r) ?? -1e15,
  exportValue: (r) => { const v = sen(r); return v == null ? null : v / 100; }, exportFormat: "money",
});
const percent = (key: "collectedBp" | "expectedGpBp" | "gpToDateBp", label: string, defaultHidden = false): Column<RenoProjectRow> => ({
  key, label, align: "right", defaultHidden,
  render: (r) => <span style={{ ...num, color: (r[key] ?? 0) < 0 ? BAD : undefined }}>{pct(r[key])}</span>, getValue: (r) => r[key] ?? -1e9,
  exportValue: (r) => (r[key] == null ? null : Number(r[key]) / 100), exportFormat: "number",
});
const gap = (which: "gapsByInvoiceDays" | "gapsByPaymentDays", i: number, label: string): Column<RenoProjectRow> => ({
  key: `${which}${i}`, label, align: "right", defaultHidden: true,
  render: (r) => <span style={num}>{days(r[which][i] ?? null)}</span>, getValue: (r) => r[which][i] ?? -1,
  exportValue: (r) => r[which][i] ?? null, exportFormat: "number",
});

/* The limit rule is the server's (backend conts/project-limit.ts); this says it in words. */
const LIMIT_LEFT = "Limit left = 70% of what the customer paid in this system and finance confirmed (Ledger setup, or the project itself, can have another share), "
  + "plus extra limit approved, less what is paid or asked for on the project. What AutoCount collected before go-live is not counted, so an old contract "
  + "can show 0.00 or a minus. While the limit check in Ledger setup is off, it is for reference only.";

/** Columns under one merged header. */
const under = (headerGroup: string, columns: Column<RenoProjectRow>[]) => columns.map((c) => ({ ...c, headerGroup }));
/** Columns outside the merged headers: what the project is and how far it has come. One category in the Columns drawer. */
const about = (columns: Column<RenoProjectRow>[]) => columns.map((c) => ({ ...c, group: "Project" }));

const COLUMNS: Column<RenoProjectRow>[] = [
  ...about([
    { key: "project", label: "Project", render: (r) => <span style={{ fontWeight: 600 }}>{r.projectName}</span>, getValue: (r) => `${r.projectCode ?? ""} ${r.projectName}` },
    { key: "so", label: "SO", defaultHidden: true, render: (r) => <span style={{ fontFamily: "var(--font-mono)" }}>{r.soDocNo}</span>, getValue: (r) => r.soDocNo },
    {
      key: "customer", label: "Customer",
      render: (r) => <span>{r.customerName}{r.customerCode && <span style={{ color: MUTED }}> {r.customerCode}</span>}</span>,
      getValue: (r) => `${r.customerCode ?? ""} ${r.customerName}`,
    },
    { key: "salesperson", label: "Salesperson", defaultHidden: true, render: (r) => r.salesperson ?? "—", getValue: (r) => r.salesperson ?? "" },
    { key: "brand", label: "Brand", defaultHidden: true, render: (r) => r.brand ?? "—", getValue: (r) => r.brand ?? "" },
    { key: "kind", label: "Type", defaultHidden: true, render: (r) => (r.kind === "INHOUSE_RENOVATION" ? "In-house renovation" : "Renovation"), getValue: (r) => r.kind },
    /* The project stage in words, or the contract status in the sales order list's words; it printed the stored "design" (W6-21). */
    { key: "status", label: "Status", render: (r) => statusWord(r), getValue: (r) => statusWord(r) },
    { key: "handover", label: "Handover", defaultHidden: true, render: (r) => fmtDate(r.handoverDate), getValue: (r) => r.handoverDate ?? "" },
    {
      key: "completionBp", label: "Completion %", align: "right", description: "Cost booked against the expected cost. A dash: no expected cost yet.",
      render: (r) => <span style={num}>{pct(completionShown(r))}</span>, getValue: (r) => completionShown(r) ?? -1e9,
      exportValue: (r) => { const v = completionShown(r); return v == null ? null : v / 100; }, exportFormat: "number",
    },
    gap("gapsByInvoiceDays", 0, "Days 1→2 (invoice)"), gap("gapsByInvoiceDays", 1, "Days 2→3 (invoice)"), gap("gapsByInvoiceDays", 2, "Days 3→4 (invoice)"),
    gap("gapsByPaymentDays", 0, "Days 1→2 (paid)"), gap("gapsByPaymentDays", 1, "Days 2→3 (paid)"), gap("gapsByPaymentDays", 2, "Days 3→4 (paid)"),
  ]),
  ...under("Invoice", [
    money("contractSen", "Contract", true),
    money("voSen", "VO", true),
    money("revisedContractSen", "Revised contract"),
    money("receivedSen", "Received"),
    money("outstandingSen", "Outstanding", true),
    percent("collectedBp", "Collected %"),
    {
      key: "next", label: "Next instalment", defaultHidden: true,
      render: (r) => (r.nextInstalment ? <span>{r.nextInstalment.seq}. {r.nextInstalment.label} <span style={num}>{rm(r.nextInstalment.amountSen)}</span></span> : "—"),
      getValue: (r) => r.nextInstalment?.amountSen ?? 0,
      exportValue: (r) => (r.nextInstalment ? `${r.nextInstalment.seq}. ${r.nextInstalment.label} ${rm(r.nextInstalment.amountSen)}` : ""),
    },
    money("invoicedSen", "Invoiced"),
    money("advanceLeftSen", "Not yet invoiced", true),
    money("earnedSen", "Earned"),
    money("differenceSen", "Difference"),
  ]),
  ...under("Cost", [
    money("expectedCostSen", "Expected cost"),
    money("costSpentSen", "Cost spent"),
    workedOut("costLeftSen", "Cost left", "Expected cost less cost spent. Red: more is spent than expected.", costLeftSen),
    money("orderedNotBilledSen", "Ordered, not billed", true),
    money("owedToSuppliersSen", "Owed to suppliers", true),
    /* Read per row on screen from the project limit route: not sorted or exported from this table. */
    { key: "limit", label: "Limit left", align: "right", defaultHidden: true, description: LIMIT_LEFT, render: (r) => <LimitLeft projectId={r.projectId} /> },
  ]),
  ...under("Margin", [
    workedOut("expectedGpSen", "Expected GP", "Revised contract less expected cost.", expectedGpSen),
    percent("expectedGpBp", "Expected GP %", true),
    workedOut("gpToDateSen", "GP to date", "Invoiced less cost spent. A dash: nothing is invoiced yet.", gpToDateSen),
    percent("gpToDateBp", "GP to date %"),
  ]),
  ...about([
    {
      key: "alerts", label: "Alerts",
      render: (r) => {
        const a = alertsOf(r);
        return a.length === 0 ? <span style={{ color: MUTED }}>—</span> : (
          <span style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {a.map((t) => <span key={t} style={{ color: BAD, border: `1px solid ${BAD}`, borderRadius: 4, padding: "0 4px", fontSize: "var(--fs-11)", whiteSpace: "nowrap" }}>{t}</span>)}
          </span>
        );
      },
      getValue: (r) => alertsOf(r).join(", "),
    },
  ]),
];

function Kpi({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "good" | "bad" }) {
  return (
    <section className={styles.card} style={{ padding: "var(--space-3) var(--space-4)", display: "flex", flexDirection: "column", gap: 2 }} aria-label={label}>
      <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>{label}</span>
      <span style={{ ...num, fontSize: 28, fontWeight: 700, color: tone === "bad" ? BAD : undefined }}>{value}</span>
      {note && <span style={{ fontSize: "var(--fs-12)", color: tone === "good" ? GOOD : tone === "bad" ? BAD : MUTED }}>{note}</span>}
    </section>
  );
}

export function RenoProjects() {
  const [asOf, setAsOf] = useState(today());
  const [tab, setTab] = useListMemory<Tab>("reno-projects", "tab", "projects", oneOf("projects", "review", "changes", "closeout"));
  const [changing, setChanging] = useState<RenoProjectRow | null>(null);
  const { can } = useAuth();
  const navigate = useNavigate();
  const canChange = can(CHANGE_KEY);
  const q = useRenoProjects(asOf);
  /* The review acts on today's figures, whatever date the table shows. */
  const now = useRenoProjects(today());
  const alerts = useCostAlerts();
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const columns = useMemo<Column<RenoProjectRow>[]>(() => (canChange ? [...COLUMNS, ...about([{
    key: "change", label: "",
    render: (r: RenoProjectRow) => (r.handedOver ? null : (
      <Button className="h-8" variant="secondary" onClick={(e) => { e.stopPropagation(); setChanging(now.data?.rows.find((x) => x.soDocNo === r.soDocNo) ?? r); }}>Change expected cost</Button>
    )),
  }])] : COLUMNS), [canChange, now.data]);
  const k = useMemo(() => kpisOf(rows), [rows]);
  /* Earned against what the books invoiced: ▲ earned is ahead (work not yet invoiced), ▼ behind (invoiced ahead of the work). */
  const diff = k.earnedSen - k.invoicedSen;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
      <PageHeader
        title="Renovation projects"
        description="Completion revenue is for management; the books follow the invoices."
        actions={tab === "projects" ? (
          <label className={styles.field} style={{ minWidth: 160 }}>
            <span className={styles.fieldLabel}>As at</span>
            <DateField value={asOf} onChange={(v) => v && setAsOf(v)} aria-label="As at" className={styles.fieldInput} />
          </label>
        ) : undefined}
      />
      <TabStrip<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "projects", label: "Projects" },
          { value: "review", label: "Needs review", count: alerts.data?.alerts.length || undefined },
          { value: "changes", label: "Changes" },
          { value: "closeout", label: "Close-out", count: (now.data?.rows ?? []).filter((r) => r.closeOut && !r.closeOut.closed).length || undefined },
        ]}
      />
      {tab === "review" && (
        <>
          <NeedsReview rows={now.data?.rows ?? []} />
          <AlertSettingsPanel />
        </>
      )}
      {tab === "changes" && <CostChanges />}
      {tab === "closeout" && <RenoCloseOut rows={now.data?.rows ?? []} loading={now.isLoading} error={now.isError} />}
      {tab === "projects" && (<>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "var(--space-3)" }}>
        {/* Full amounts, as finance reads them on the Balance sheet (walk W6-21: "29.9K" for RM 29,865.00). Invoiced is the
            invoices issued, which the books hold only once the ledger posts them. */}
        <Kpi label="Revised contracts (RM)" value={q.data ? rm(k.revisedSen) : "—"} note={q.data ? `${rows.length} project${rows.length === 1 ? "" : "s"}` : undefined} />
        <Kpi label="Invoiced (RM)" value={q.data ? rm(k.invoicedSen) : "—"} />
        <Kpi label="Earned by completion (RM)" value={q.data ? rm(k.earnedSen) : "—"}
          note={q.data ? (diff === 0 ? "Same as invoiced" : `${diff > 0 ? "▲" : "▼"} RM ${rm(Math.abs(diff))} ${diff > 0 ? "of work not yet invoiced" : "invoiced ahead of the work"}`) : undefined} />
        <Kpi label="Projects over budget" value={q.data ? String(k.overBudget) : "—"} tone={k.overBudget > 0 ? "bad" : undefined}
          note={q.data ? (k.overBudget > 0 ? "Cost spent above the expected cost" : "None") : undefined} />
      </div>
      <DataTable<RenoProjectRow>
        tableId="conts-reno-projects"
        exportName="renovation-projects"
        exportXlsx
        columns={columns}
        rows={q.data ? rows : null}
        loading={q.isLoading}
        error={q.isError ? "The projects did not load." : null}
        emptyLabel="No renovation contracts yet."
        getRowKey={(r) => r.soDocNo}
        onRowClick={(r) => { if (r.projectId != null) navigate(`/renovation/projects/${r.projectId}`); }}
        clientSearch={{ placeholder: "Project, customer or SO" }}
      />
      <div style={{ display: "grid", gap: 4, fontSize: "var(--fs-12)", color: MUTED }}>
        <p style={{ margin: 0 }}>
          Completion % = cost booked ÷ expected cost, at most 99% until handover; a dash while there is no expected cost. Earned = completion × revised contract.
          Old contracts need their cost before go-live (<Link to="/scm/ledger-setup">Ledger setup</Link>).
        </p>
        <p style={{ margin: 0 }}>{LIMIT_LEFT}</p>
      </div>
      </>)}
      {changing && <ExpectedCostDialog row={changing} onClose={() => setChanging(null)} />}
    </div>
  );
}
