// Conts only (not part of Houzs's code): Maintenance spend — /scm/maintenance-spend (chew 4 Dec 2026; backend
// conts/maintenance-spend.ts). What staff spent on maintenance in a month, one row per receipt line: the lines handed
// in for a maintenance job (the job's Claim box in Property OS) or put on Maintenance (the Receipts page). Each shows
// the day on the receipt, the unit, the job, what the owner pays, what was bought, the shop, the receipt and its status,
// who handed it in, and the amount; the receipt's photos open from the row. A receipt kept on a job only as a photo has
// no amount, so the page says it is not here.
// In Finance's table (chew: "你可以套用finance 的table"). The job opens in Property OS ("从这里我也要可以点开task"), where
// its owner charge is set: Who pays, the amount and the billing date, then Mark done ("点开job 就是放charge回owner多少").
// A line with no job can be put on one of its unit's jobs here ("就放在到时让他们选job").
import { useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { StatCard } from "../components/StatCard";
import { DataTable, type Column } from "../components/DataTable";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { useChoice } from "../vendor/scm/components/ChoiceDialog";
import { fmtSenPlain } from "../vendor/shared/format";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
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
export type Spend = {
  month: string; from: string; to: string; maintenance: string | null; rows: SpendRow[];
  totals: { lines: number; amountSen: number; onJob: { lines: number; amountSen: number }; noJob: { lines: number; amountSen: number } };
  jobBilling?: boolean;
  choices?: Record<string, JobChoice[]>;
  mayChooseJob?: boolean;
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

  const stats = [
    { label: "Spent", sen: d?.totals.amountSen, lines: d?.totals.lines },
    { label: "For a job", sen: d?.totals.onJob.amountSen, lines: d?.totals.onJob.lines },
    { label: "No job named", sen: d?.totals.noJob.amountSen, lines: d?.totals.noJob.lines },
  ];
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader
        eyebrow="Maintenance"
        title="Maintenance spend"
        description={`${monthName(month)}. What staff spent on maintenance, one line per receipt line, by the day on the receipt.`}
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

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
        {stats.map((s) => (
          <div key={s.label} role="group" aria-label={s.label}>
            <StatCard label={`${s.label} (RM)`} value={s.sen == null ? null : fmtSenPlain(s.sen)} subtitle={s.lines == null ? undefined : lineCount(s.lines)}
              pending={q.isLoading} failed={q.isError} onRetry={() => void q.refetch()} />
          </div>
        ))}
      </div>

      {d && d.maintenance == null && (
        <p role="status" style={note}>No department is set as Maintenance, so only receipts for a job are listed.</p>
      )}
      {problem && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{problem}</div>}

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
  );
}
