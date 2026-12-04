// Conts only (not part of Houzs's code): Maintenance spend — /scm/maintenance-spend (chew 4 Dec 2026; backend
// conts/maintenance-spend.ts). What staff spent on maintenance in a month, one row per receipt line: the lines handed
// in for a maintenance job (the job's Claim box in Property OS) or put on Maintenance (the Receipts page). Each shows
// the day on the receipt, the unit, the job, what the owner pays, what was bought, the shop, the receipt and its status,
// who handed it in, and the amount; the receipt's photos open from the row. A receipt kept on a job only as a photo has
// no amount, so the page says it is not here.
// In Finance's table (chew: "你可以套用finance 的table"). The job opens in Property OS ("从这里我也要可以点开task"), where
// its owner charge is set: Who pays, the amount and the billing date, then Mark done ("点开job 就是放charge回owner多少").
// A line with no job can be put on one of its unit's jobs here ("就放在到时让他们选job").
// A second tab, Paid by finance: what finance paid itself on 650-0120, where finance charges the owners ("2. 我这边直接做
// 付款的", "那边他们会计算要 charge 多少，或者说直接fully cover by owner"; ChargeOwnerDialog.tsx). A tab of its own, not
// under the claims ("在这边做tab， 别做在claim 表下面"). One line a payment, with a word for where it stands with the
// owners; a double-click opens it, where the owners are charged ("做好看整齐，要可以双击点开").
import { useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { Button } from "../components/Button";
import { StatCard } from "../components/StatCard";
import { DataTable, type Column } from "../components/DataTable";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { useChoice } from "../vendor/scm/components/ChoiceDialog";
import { fmtSenPlain } from "../vendor/shared/format";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import {
  CHARGE_STATE, ChargeBadge, ChargeOwnerDialog, PLACEMENT_SHORT, SOURCE, chargeState, chargedOf, type FinanceRow,
} from "./ChargeOwnerDialog";
import { FileButtons } from "./ClaimsParts";
import { RECEIPT_STATUS, financeReceiptFileUrl } from "./claimsQueries";
import { monthName, shiftMonth } from "./CleaningPnl";
import { CONTS_EMBEDDED, openInPropertyOs } from "./embed";

/** Where a job stands, as Property OS shows it. */
export type JobStage = "done" | "repaired" | "open";
/** What a job charges, as the job keeps it in Property OS. Money in sen. */
export type JobCharge = {
  stage: JobStage; chargeTo: string | null; quoteSen: number | null; finalSen: number | null;
  ownerChargedSen: number | null; billingDate: string | null;
};
export type JobChoice = { id: string; title: string; reportedOn: string | null; stage: JobStage };
export type SpendRow = {
  receiptId: string; receiptNo: string; lineId: string; spendDate: string;
  unitId: string | null; unitLabel: string | null; jobId: string | null; jobTitle: string | null;
  what: string | null; shop: string | null; amountSen: number; status: string; handedInBy: string;
  files: Array<{ id: string; fileName: string; mime: string }>;
  jobCharge?: JobCharge | null;
  recovery?: { amountSen: number; charged: boolean } | null;
  canChooseJob?: boolean;
};
/** What finance paid itself on 650-0120 in the month (backend conts/finance-payments.ts). */
export type Finance = {
  account: string; listedFrom: string; listed: boolean; ready: boolean; rows: FinanceRow[];
  totals: { lines: number; amountSen: number; chargedSen: number };
};
export type Spend = {
  month: string; from: string; to: string; maintenance: string | null; rows: SpendRow[];
  totals: { lines: number; amountSen: number; onJob: { lines: number; amountSen: number }; noJob: { lines: number; amountSen: number } };
  jobBilling?: boolean;
  choices?: Record<string, JobChoice[]>;
  mayChooseJob?: boolean;
  finance?: Finance;
  mayChargeOwner?: boolean;
};

const MUTED = "var(--fg-muted)";
const num: CSSProperties = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const note: CSSProperties = { margin: 0, color: MUTED, fontSize: "var(--fs-13)" };
const small: CSSProperties = { color: MUTED, fontSize: "var(--fs-12)" };
const stack: CSSProperties = { display: "flex", flexDirection: "column", gap: 2, alignItems: "flex-start" };
const button: CSSProperties = { padding: "4px 10px", border: "1px solid var(--line)", borderRadius: 8, background: "transparent", cursor: "pointer" };
const linkButton: CSSProperties = {
  padding: 0, border: 0, background: "transparent", cursor: "pointer", color: "var(--accent, var(--fg))", textAlign: "left",
  textDecoration: "underline", textUnderlineOffset: 2, font: "inherit",
};
const dash = <span style={{ color: MUTED }}>—</span>;
/** The page's two lists. */
type Tab = "claims" | "finance";
const TAB_LABEL: Record<Tab, string> = { claims: "Staff claims", finance: "Paid by finance" };

/** This month in Malaysia, YYYY-MM. */
const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
export const lineCount = (n: number): string => `${n} ${n === 1 ? "receipt line" : "receipt lines"}`;
/** A receipt's status in words, as on Petty cash. */
export const statusLabel = (s: string): string => (RECEIPT_STATUS as Record<string, string>)[s] ?? s;
/** A job's stage in Property OS's words. */
export const STAGE: Record<JobStage, string> = { done: "Done", repaired: "Repair finished", open: "Open" };
/** Who pays a job, as Property OS's Maintenance words it. */
const PAYER: Record<string, string> = { owner: "owner pays", the_conts: "company pays", guest_deposit: "guest pays", warranty: "warranty" };
/** The job in Property OS: Maintenance opens the job named in the address. */
export const jobPath = (jobId: string): string => `/operations/maintenance?id=${encodeURIComponent(jobId)}`;

/** What the owner pays for a row's spend, and why (chew, 4 Dec 2026: "charge回owner多少"). A job charges the owner once it
 *  is Done, with the job's Who pays and amount; staff receipts for a job are never charged on their own. A line with no
 *  job reaches the owner only through the owner recovery finance set on the claim (Petty cash). `jobsToChoose`: how many
 *  of the line's unit's jobs it can be put on; with none, there is no job to choose first (C-17-10, chew 4 Dec 2026). */
export function ownerPays(r: SpendRow, jobsToChoose = 0): { sen: number | null; why: string } {
  if (r.jobId) {
    const j = r.jobCharge;
    if (!j) return { sen: null, why: "Set in the job" };
    if (j.ownerChargedSen) return { sen: j.ownerChargedSen, why: j.billingDate ? `Charged, billed ${j.billingDate}` : "Charged" };
    if (j.stage === "done") return { sen: null, why: j.chargeTo && j.chargeTo !== "owner" ? `Done · ${PAYER[j.chargeTo] ?? j.chargeTo}` : "Done, nothing charged" };
    const who = j.chargeTo && j.chargeTo !== "owner" ? ` · ${PAYER[j.chargeTo] ?? j.chargeTo}` : "";
    const quote = j.quoteSen != null && (!j.chargeTo || j.chargeTo === "owner") ? ` · quote ${fmtSenPlain(j.quoteSen)}` : "";
    return { sen: null, why: `Not yet: ${j.stage === "repaired" ? "repair finished, not Done" : "job open"}${who}${quote}` };
  }
  if (r.recovery) return { sen: r.recovery.amountSen, why: r.recovery.charged ? "Paid back on the claim (charged)" : "Paid back on the claim, once checked" };
  return { sen: null, why: r.canChooseJob && jobsToChoose > 0 ? "Choose the job first" : "No job" };
}

function JobCell({ r, choices, mayChoose, onChoose, busy }: {
  r: SpendRow; choices: JobChoice[]; mayChoose: boolean; onChoose: (r: SpendRow) => void; busy: boolean;
}) {
  if (r.jobId) {
    const title = r.jobTitle ?? "A job no longer listed";
    const stage = r.jobCharge ? STAGE[r.jobCharge.stage] : null;
    return (
      <span style={stack}>
        {CONTS_EMBEDDED
          ? <button type="button" style={linkButton} title="Open the job in Maintenance" onClick={(e) => { e.stopPropagation(); openInPropertyOs(jobPath(r.jobId!)); }}>{title}</button>
          : <span>{title}</span>}
        {stage && <span style={small}>{stage}</span>}
      </span>
    );
  }
  return (
    <span style={stack}>
      <span style={{ color: MUTED }}>No job named</span>
      {r.canChooseJob && mayChoose && choices.length > 0 && (
        <button type="button" style={{ ...button, fontSize: "var(--fs-12)" }} disabled={busy} onClick={(e) => { e.stopPropagation(); onChoose(r); }}>Choose job</button>
      )}
      {r.canChooseJob && choices.length === 0 && <span style={small}>No repair job on this unit</span>}
    </span>
  );
}

export const paymentCount = (n: number): string => `${n} ${n === 1 ? "payment" : "payments"}`;
/** Each owner charged for a payment, in full: the unit, the amount, O2 or Add. ded., and the statement month. */
export const chargesText = (r: FinanceRow): string => r.charges
  .map((c) => `${c.unitLabel ?? "A unit"} · ${fmtSenPlain(c.amountSen)} · ${PLACEMENT_SHORT[c.placement]}${c.landsIn ? ` · ${monthName(c.landsIn)}` : ""}`)
  .join("; ");

/** A statement month, short: "Nov 2026". */
const shortMonth = (m: string): string =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-MY", { month: "short", year: "numeric", timeZone: "UTC" });

/** What the owners pay, and under it, briefly, where it went; the whole of it on hover and in the payment. */
function FinanceOwnerCell({ r }: { r: FinanceRow }) {
  const total = chargedOf(r);
  const one = r.charges.length === 1 ? r.charges[0]! : null;
  const places = [...new Set(r.charges.map((c) => c.placement))];
  const where = one ? [PLACEMENT_SHORT[one.placement], one.landsIn ? shortMonth(one.landsIn) : null].filter(Boolean).join(" · ")
    : r.charges.length > 1 ? `${r.charges.length} units${places.length === 1 ? ` · ${PLACEMENT_SHORT[places[0]!]}` : ""}` : null;
  const requested = r.requestRecoveries.reduce((n, x) => n + x.amountSen, 0);
  return (
    <span style={{ ...stack, alignItems: "flex-end" }} title={chargesText(r) || undefined}>
      {total > 0 ? <span style={{ ...num, fontWeight: 600 }}>{fmtSenPlain(total)}</span> : dash}
      {where && <span style={{ ...small, whiteSpace: "nowrap" }}>{where}</span>}
      {total === 0 && requested > 0 && <span style={{ ...small, whiteSpace: "nowrap" }}>{`${fmtSenPlain(requested)} on the request`}</span>}
    </span>
  );
}

export function MaintenanceSpend() {
  const latest = thisMonth();
  const [month, setMonth] = useState(shiftMonth(latest, -1));
  const [problem, setProblem] = useState<string | null>(null);
  const qc = useQueryClient();
  const choose = useChoice();
  const q = useQuery({
    queryKey: ["conts-maintenance-spend", month],
    queryFn: () => authedFetch<Spend>(`/accounting/reports/maintenance-spend?month=${encodeURIComponent(month)}`),
    staleTime: 60_000,
  });
  const link = useMutation({
    mutationFn: (v: { lineId: string; jobId: string }) => authedFetch<{ ok: true; jobTitle: string }>(
      `/accounting/reports/maintenance-spend/lines/${encodeURIComponent(v.lineId)}/job`, { method: "POST", body: JSON.stringify({ jobId: v.jobId }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["conts-maintenance-spend"] }),
  });
  const d = q.data;
  const choices = d?.choices ?? {};
  const mayChoose = !!d?.mayChooseJob;
  const finance = d?.finance;
  const mayCharge = !!d?.mayChargeOwner && !!finance?.ready;
  const [charging, setCharging] = useState<FinanceRow | null>(null);
  const [tab, setTab] = useState<Tab>("claims");

  const pickJob = async (r: SpendRow) => {
    const jobs = r.unitId ? choices[r.unitId] ?? [] : [];
    const jobId = await choose({
      title: `Which job is ${r.receiptNo}'s RM ${fmtSenPlain(r.amountSen)} for?`,
      body: `${r.unitLabel ?? "The unit"}${r.what ? `: ${r.what}` : ""}. Its cost then counts on the job, and the owner is charged through the job.`,
      options: jobs.map((j) => ({ value: j.id, label: j.title, detail: [j.reportedOn ? `Reported ${j.reportedOn}` : null, STAGE[j.stage]].filter(Boolean).join(" · ") })),
    });
    if (!jobId) return;
    setProblem(null);
    try { await link.mutateAsync({ lineId: r.lineId, jobId }); }
    catch (e) { setProblem(`${r.receiptNo}: ${e instanceof Error ? e.message : "Not saved. Try again."}`); }
  };

  /* Not charged: a payment that stands, with no owner charged and no payment request paid back by an owner. */
  const notCharged = (finance?.rows ?? []).filter((r) => !r.reversed && !r.charges.length && !r.requestRecoveries.length);
  const stats = tab === "claims" ? [
    { label: "Spent", sen: d?.totals.amountSen, sub: d ? lineCount(d.totals.lines) : undefined },
    { label: "For a job", sen: d?.totals.onJob.amountSen, sub: d ? lineCount(d.totals.onJob.lines) : undefined },
    { label: "No job named", sen: d?.totals.noJob.amountSen, sub: d ? lineCount(d.totals.noJob.lines) : undefined },
  ] : [
    { label: "Paid by finance", sen: finance?.totals.amountSen, sub: finance ? paymentCount(finance.totals.lines) : undefined },
    {
      label: "Charged to owners", sen: finance?.totals.chargedSen,
      sub: finance ? paymentCount(finance.rows.filter((r) => r.charges.length > 0).length) : undefined,
    },
    { label: "Not charged", sen: finance ? notCharged.reduce((n, r) => n + r.amountSen, 0) : undefined, sub: finance ? paymentCount(notCharged.length) : undefined },
  ];
  const counts: Record<Tab, number | null> = { claims: d ? d.totals.lines : null, finance: finance?.listed ? finance.totals.lines : null };
  const financeListed = !finance || finance.listed;
  const sumOf = (rs: SpendRow[]) => rs.reduce((n, r) => n + r.amountSen, 0);
  /** What the owner pays for a row, knowing whether its unit has jobs to choose. */
  const owes = (r: SpendRow) => ownerPays(r, r.unitId ? (choices[r.unitId] ?? []).length : 0);

  const columns = useMemo<Column<SpendRow>[]>(() => [
    {
      key: "date", label: "Date", render: (r) => <span style={num}>{r.spendDate}</span>, getValue: (r) => r.spendDate,
      filterType: "date", dateValue: (r) => r.spendDate,
    },
    { key: "unit", label: "Unit", render: (r) => (r.unitLabel ? <span style={{ whiteSpace: "nowrap", fontWeight: 600 }}>{r.unitLabel}</span> : dash), getValue: (r) => r.unitLabel ?? "" },
    {
      key: "job", label: "Job", width: "240px",
      render: (r) => <JobCell r={r} choices={r.unitId ? choices[r.unitId] ?? [] : []} mayChoose={mayChoose} onChoose={(x) => void pickJob(x)} busy={link.isPending} />,
      getValue: (r) => (r.jobId ? r.jobTitle ?? "A job no longer listed" : "No job named"),
    },
    {
      key: "owner", label: "Owner pays (RM)", align: "right",
      description: "What the job charges the owner: set in the job (Who pays, the amount, the billing date), charged when it is marked Done. A line with no job: what finance set the owner to pay back on the claim.",
      render: (r) => {
        const o = owes(r);
        return (
          <span style={{ ...stack, alignItems: "flex-end" }}>
            {o.sen != null ? <span style={{ ...num, fontWeight: 600 }}>{fmtSenPlain(o.sen)}</span> : dash}
            <span style={{ ...small, textAlign: "right" }}>{o.why}</span>
          </span>
        );
      },
      getValue: (r) => owes(r).why, sortValue: (r) => owes(r).sen ?? -1,
      exportValue: (r) => { const s = owes(r).sen; return s == null ? null : s / 100; }, exportFormat: "money",
    },
    { key: "ownerWhy", label: "Owner pays: why", defaultHidden: true, render: (r) => owes(r).why, getValue: (r) => owes(r).why },
    { key: "what", label: "What", width: "220px", render: (r) => r.what ?? dash, getValue: (r) => r.what ?? "" },
    { key: "shop", label: "Shop", render: (r) => r.shop ?? dash, getValue: (r) => r.shop ?? "" },
    {
      key: "receipt", label: "Receipt",
      render: (r) => (
        <span style={stack}>
          <span style={{ fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{r.receiptNo}</span>
          <span style={{ ...small, whiteSpace: "nowrap" }}>{statusLabel(r.status)}</span>
          <FileButtons compact files={r.files} open={(fid, mime) => financeReceiptFileUrl(r.receiptId, fid, mime)} />
        </span>
      ),
      getValue: (r) => r.receiptNo, searchValue: (r) => `${r.receiptNo} ${statusLabel(r.status)}`,
    },
    { key: "status", label: "Status", defaultHidden: true, render: (r) => statusLabel(r.status), getValue: (r) => statusLabel(r.status) },
    { key: "by", label: "Handed in by", render: (r) => r.handedInBy || dash, getValue: (r) => r.handedInBy },
    {
      key: "amount", label: "Amount (RM)", align: "right",
      render: (r) => <span style={{ ...num, fontWeight: 600 }}>{fmtSenPlain(r.amountSen)}</span>, getValue: (r) => r.amountSen,
      exportValue: (r) => r.amountSen / 100, exportFormat: "money", total: (rs) => <span style={num}>{fmtSenPlain(sumOf(rs))}</span>,
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pickJob reads the same data the deps name
  ], [choices, mayChoose, link.isPending]);

  const financeColumns = useMemo<Column<FinanceRow>[]>(() => [
    { key: "date", label: "Date", width: "100px", render: (r) => <span style={num}>{r.date}</span>, getValue: (r) => r.date, filterType: "date", dateValue: (r) => r.date },
    {
      key: "payment", label: "Payment", width: "185px",
      render: (r) => (
        <span style={stack}>
          <span style={{ fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{r.docNo}</span>
          <span style={{ ...small, whiteSpace: "nowrap" }}>{`${SOURCE[r.source]} · ${r.jeNo}`}</span>
        </span>
      ),
      getValue: (r) => r.docNo, searchValue: (r) => `${r.docNo} ${r.jeNo} ${SOURCE[r.source]}`,
    },
    { key: "unit", label: "Unit", width: "225px", render: (r) => (r.unitLabel ? <span style={{ whiteSpace: "nowrap", fontWeight: 600 }}>{r.unitLabel}</span> : dash), getValue: (r) => r.unitLabel ?? "" },
    { key: "what", label: "What", width: "215px", render: (r) => r.what ?? dash, getValue: (r) => r.what ?? "" },
    { key: "paidTo", label: "Paid to", width: "180px", render: (r) => r.paidTo ?? dash, getValue: (r) => r.paidTo ?? "" },
    {
      key: "status", label: "Status", width: "118px",
      description: "Not charged; Charged (the owners pay all of it); Part charged (the company bears the rest); On the request (an owner pays it back on its payment request); Reversed (reversed in the ledger: remove its charges).",
      render: (r) => <ChargeBadge row={r} />,
      getValue: (r) => CHARGE_STATE[chargeState(r)].label,
    },
    {
      key: "owner", label: "Owner pays (RM)", align: "right", width: "160px",
      description: "What finance charged the owners of this payment: O2 (the owner's alone, after the split) or Add. ded. (shared, before the split), and the statement month it went on.",
      render: (r) => <FinanceOwnerCell r={r} />,
      getValue: (r) => chargedOf(r), sortValue: (r) => chargedOf(r),
      exportValue: (r) => chargedOf(r) / 100, exportFormat: "money", total: (rs) => <span style={num}>{fmtSenPlain(rs.reduce((n, r) => n + chargedOf(r), 0))}</span>,
    },
    { key: "chargedTo", label: "Charged to", defaultHidden: true, render: (r) => chargesText(r) || dash, getValue: (r) => chargesText(r) },
    {
      key: "amount", label: "Amount (RM)", align: "right", width: "115px",
      render: (r) => <span style={{ ...num, fontWeight: 600, textDecoration: r.reversed ? "line-through" : undefined }}>{fmtSenPlain(r.amountSen)}</span>,
      getValue: (r) => r.amountSen, exportValue: (r) => r.amountSen / 100, exportFormat: "money",
      total: (rs) => <span style={num}>{fmtSenPlain(rs.filter((r) => !r.reversed).reduce((n, r) => n + r.amountSen, 0))}</span>,
    },
  ], []);
  /* Why the payment opens without the editing, for anyone who may not charge owners. */
  const whyNot = !finance?.ready ? "Owners cannot be charged here yet: the database update for it is not in."
    : d?.mayChargeOwner ? null : "Charging owners needs the right to write payment vouchers.";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader
        eyebrow="Maintenance"
        title="Maintenance spend"
        description={tab === "claims"
          ? `${monthName(month)}. What staff spent on maintenance, one line per receipt line, by the day on the receipt.`
          : `${monthName(month)}. What finance paid itself on ${finance?.account ?? "650-0120"}, one line per ledger line, by the day in the ledger. Double-click a payment to open it and charge its owners.`}
        actions={(
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <button type="button" style={button} aria-label="Previous month" onClick={() => setMonth((m) => shiftMonth(m, -1))}>‹</button>
            <label className={styles.field} style={{ minWidth: 160 }}>
              <span className={styles.fieldLabel}>Month</span>
              <input type="month" value={month} max={latest} aria-label="Month" className={styles.fieldInput}
                onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} />
            </label>
            <button type="button" style={button} aria-label="Next month" disabled={month >= latest} onClick={() => setMonth((m) => shiftMonth(m, 1))}>›</button>
          </div>
        )}
      />

      <div role="tablist" aria-label="Maintenance spend" style={{ display: "flex", gap: 8 }}>
        {(Object.keys(TAB_LABEL) as Tab[]).map((k) => (
          <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? "primary" : "secondary"} className="h-8" onClick={() => setTab(k)}>
            {counts[k] == null ? TAB_LABEL[k] : `${TAB_LABEL[k]} · ${counts[k]}`}
          </Button>
        ))}
      </div>

      {(tab === "claims" || financeListed) && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
          {stats.map((s) => (
            <div key={s.label} role="group" aria-label={s.label}>
              <StatCard label={`${s.label} (RM)`} value={s.sen == null ? null : fmtSenPlain(s.sen)} subtitle={s.sub}
                pending={q.isLoading} failed={q.isError} onRetry={() => void q.refetch()} />
            </div>
          ))}
        </div>
      )}
      {problem && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{problem}</div>}

      {tab === "claims" && (
        <div role="tabpanel" aria-label="Staff claims" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {d && d.maintenance == null && (
            <p role="status" style={note}>No department is set as Maintenance, so only receipts for a job are listed.</p>
          )}
          <DataTable<SpendRow>
            tableId="conts-maintenance-spend"
            caption="Receipt lines"
            exportName={`maintenance-spend-${month}`}
            exportXlsx
            columns={columns}
            rows={d?.rows ?? null}
            loading={q.isLoading}
            error={q.isError ? "The list did not load." : null}
            emptyLabel={`No maintenance receipts for ${monthName(month)}.`}
            getRowKey={(r) => r.lineId}
            clientSearch={{ placeholder: "Unit, job, shop or receipt" }}
          />
          <p style={note}>
            Receipts handed in for a maintenance job (the job's Claim box), or put on Maintenance (the Receipts page). Rejected
            and replaced receipts are left out. A receipt kept on a job only as a photo or a file has no amount, so it is not
            here: ask for it to be handed in from the job's Claim box. What the owner pays is set in the job: open it, set Who
            pays, the amount and the billing date, then mark it Done. A line with no job: choose its job, so its cost and the
            owner's charge go through the job.
          </p>
        </div>
      )}

      {tab === "finance" && (
        <div role="tabpanel" aria-label="Paid by finance" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {!financeListed && (
            <p role="status" style={note}>Listed from November 2026. Until October, AutoCount and the owner workbook settled what owners paid back.</p>
          )}
          {finance?.listed && !finance.ready && (
            <p role="status" style={note}>Owners cannot be charged here yet: the database update for it is not in.</p>
          )}
          {financeListed && (
            <DataTable<FinanceRow>
              tableId="conts-maintenance-spend-finance"
              caption="Finance's payments"
              exportName={`maintenance-spend-finance-${month}`}
              exportXlsx
              columns={financeColumns}
              rows={q.isLoading ? null : finance?.rows ?? []}
              loading={q.isLoading}
              error={q.isError ? "The list did not load." : null}
              emptyLabel={`No payments on ${finance?.account ?? "650-0120"} for ${monthName(month)}.`}
              getRowKey={(r) => r.lineId}
              onRowDoubleClick={setCharging}
              clientSearch={{ placeholder: "Unit, payment, what or who was paid" }}
            />
          )}
          <p style={note}>
            What finance paid itself on {finance?.account ?? "650-0120"} (upkeep and maintenance of the homestay premises): payment
            vouchers, AP invoices and AutoCount payments, by the day in the ledger. A voucher that pays a staff claim is under
            Staff claims, with its claim. Double-click a payment to open it: there finance puts what each unit's owner pays
            on the owner's statement, O2, the owner's alone after the split, or Add. ded., shared before the split. It goes
            on the statement for the payment's month, or on the next month not yet final. Nothing is charged until it is
            saved.
          </p>
        </div>
      )}

      {charging && (
        <ChargeOwnerDialog
          key={charging.lineId}
          row={charging}
          may={mayCharge}
          whyNot={whyNot}
          onClose={() => setCharging(null)}
          onSaved={() => { setCharging(null); void qc.invalidateQueries({ queryKey: ["conts-maintenance-spend"] }); }}
        />
      )}
    </div>
  );
}
