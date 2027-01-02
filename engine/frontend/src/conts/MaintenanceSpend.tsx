// Conts only (not part of Houzs's code): Maintenance spend — /scm/maintenance-spend (chew 4 Dec 2026; backend
// conts/maintenance-spend.ts). What staff spent on maintenance in a month, one row per receipt line: the lines handed
// in for a maintenance job (the job's Claim box in Property OS) or put on Maintenance (the Receipts page). Each shows
// the day on the receipt, the unit, the job, what the owner pays, what was bought, the shop, the receipt and its status,
// who handed it in, and the amount; the receipt's photos open from the row. A receipt kept on a job only as a photo has
// no amount, so the page says it is not here.
// In Finance's table (chew: "你可以套用finance 的table"). The job opens in Property OS ("从这里我也要可以点开task"), where
// its owner charge is set: Who pays, the amount and the billing date, then Mark done ("点开job 就是放charge回owner多少").
// A line with no job can be put on one of its unit's jobs here ("就放在到时让他们选job").
// A line opens with a double-click ("这个staffclaim 也要可以双击点开"): the line, its receipt's photos, its job, and what
// the owner pays and why, in whole sentences. A line with no job can be put on its job there as well.
// A second tab, Paid by finance: what finance paid itself on 650-0120, where finance charges the owners ("2. 我这边直接做
// 付款的", "那边他们会计算要 charge 多少，或者说直接fully cover by owner"; ChargeOwnerDialog.tsx). A tab of its own, not
// under the claims ("在这边做tab， 别做在claim 表下面"). One line a payment, with a word for where it stands with the
// owners; a double-click opens it, where the owners are charged ("做好看整齐，要可以双击点开").
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import { isMonth, oneOf, useListMemory } from "../hooks/useListMemory";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { StatCard } from "../components/StatCard";
import { DataTable, type Column } from "../components/DataTable";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { useChoice } from "../vendor/scm/components/ChoiceDialog";
import { Modal } from "../vendor/scm/components/Modal";
import { fmtSenPlain, fmtDate } from "../vendor/shared/format";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import {
  CHARGE_STATE, ChargeBadge, ChargeOwnerDialog, PLACEMENT_SHORT, SOURCE, chargeState, chargedOf, type FinanceRow,
} from "./ChargeOwnerDialog";
import { FileButtons } from "./ClaimsParts";
import { RECEIPT_STATUS, financeReceiptFileUrl } from "./claimsQueries";
import { monthName, shiftMonth } from "./months";
import { CONTS_EMBEDDED, openInPropertyOs } from "./embed";
import { humaniseStatusKey } from "../vendor/scm/lib/status-pill";
import { userErrorText } from "../lib/error-sentences";
import { useToday } from "../lib/useToday";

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

export const lineCount = (n: number): string => `${n} ${n === 1 ? "receipt line" : "receipt lines"}`;
/** A receipt's status in words, as on Petty cash. */
export const statusLabel = (s: string): string => (RECEIPT_STATUS as Record<string, string>)[s] ?? humaniseStatusKey(s);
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
    if (j.ownerChargedSen) return { sen: j.ownerChargedSen, why: j.billingDate ? `Charged, billed ${fmtDate(j.billingDate)}` : "Charged" };
    if (j.stage === "done") return { sen: null, why: j.chargeTo && j.chargeTo !== "owner" ? `Done · ${PAYER[j.chargeTo] ?? j.chargeTo}` : "Done, nothing charged" };
    const who = j.chargeTo && j.chargeTo !== "owner" ? ` · ${PAYER[j.chargeTo] ?? j.chargeTo}` : "";
    const quote = j.quoteSen != null && (!j.chargeTo || j.chargeTo === "owner") ? ` · quote ${fmtSenPlain(j.quoteSen)}` : "";
    return { sen: null, why: `Not yet: ${j.stage === "repaired" ? "repair finished, not Done" : "job open"}${who}${quote}` };
  }
  if (r.recovery) return { sen: r.recovery.amountSen, why: r.recovery.charged ? "Paid back on the claim (charged)" : "Paid back on the claim, once checked" };
  return { sen: null, why: r.canChooseJob && jobsToChoose > 0 ? "Choose the job first" : "No job" };
}

/** Who pays a job, as a sentence names it. */
const PAYER_NAMED: Record<string, string> = { owner: "the owner", the_conts: "the company", guest_deposit: "the guest's deposit", warranty: "the warranty" };

/** What the owner pays for a line and why, in whole sentences, for the line's dialog: the cases of ownerPays. */
export function ownerPaysInFull(r: SpendRow, jobsToChoose = 0): string {
  if (r.jobId) {
    const j = r.jobCharge;
    if (!j) return "What the owner pays is set in the job, in Maintenance.";
    if (j.ownerChargedSen) {
      return `The owner is charged RM ${fmtSenPlain(j.ownerChargedSen)} through the job${j.billingDate ? `, billed ${fmtDate(j.billingDate)}` : ""}. `
        + "This receipt is part of the job's cost, so it is not charged on its own.";
    }
    const payer = j.chargeTo && j.chargeTo !== "owner" ? PAYER_NAMED[j.chargeTo] ?? j.chargeTo : null;
    if (j.stage === "done") return payer ? `Nothing: the job is Done, and ${payer} pays.` : "Nothing: the job was marked Done with no charge to the owner.";
    const now = j.stage === "repaired" ? "the repair is finished but the job is not Done yet" : "the job is still open";
    if (payer) return `Nothing so far: the job says ${payer} pays, and ${now}.`;
    const quote = j.quoteSen != null ? ` The job's quote is RM ${fmtSenPlain(j.quoteSen)}.` : "";
    return `Not yet: ${now}, and the owner is charged through the job only once it is marked Done.${quote} `
      + "Set Who pays and the amount in the job, then mark it Done.";
  }
  if (r.recovery) {
    return `The owner pays RM ${fmtSenPlain(r.recovery.amountSen)} back on the claim, as finance set it in Petty cash, `
      + (r.recovery.charged ? "and it is charged." : "charged once the claim is checked.");
  }
  if (r.canChooseJob && jobsToChoose > 0) return "Not yet: choose the job first, and the owner is then charged through the job.";
  return "Nothing: this line is on no job, and its claim has no owner recovery for it.";
}

/** A control in a row keeps its own double-click: it does not also open the line. */
const keepInRow = (e: MouseEvent) => e.stopPropagation();

function JobCell({ r, choices, mayChoose, onChoose, busy }: {
  r: SpendRow; choices: JobChoice[]; mayChoose: boolean; onChoose: (r: SpendRow) => void; busy: boolean;
}) {
  if (r.jobId) {
    const title = r.jobTitle ?? "A job no longer listed";
    const stage = r.jobCharge ? STAGE[r.jobCharge.stage] : null;
    return (
      <span style={stack}>
        {CONTS_EMBEDDED
          ? (
            <button type="button" style={linkButton} title="Open the job in Maintenance" onDoubleClick={keepInRow}
              onClick={(e) => { e.stopPropagation(); openInPropertyOs(jobPath(r.jobId!)); }}>{title}</button>
          )
          : <span>{title}</span>}
        {stage && <span style={small}>{stage}</span>}
      </span>
    );
  }
  return (
    <span style={stack}>
      <span style={{ color: MUTED }}>No job named</span>
      {r.canChooseJob && mayChoose && choices.length > 0 && (
        <button type="button" style={{ ...button, fontSize: "var(--fs-12)" }} disabled={busy} onDoubleClick={keepInRow}
          onClick={(e) => { e.stopPropagation(); onChoose(r); }}>Choose job</button>
      )}
      {r.canChooseJob && choices.length === 0 && <span style={small}>No repair job on this unit</span>}
    </span>
  );
}

/** A receipt's status as a badge: done with, rejected, or still with finance (neutral). */
const RECEIPT_TONE: Record<string, "success" | "error"> = { CHECKED: "success", TOPPED_UP: "success", PAID_BACK: "success", REPAID: "success", REJECTED: "error" };
/** A job's stage as a badge. */
const STAGE_TONE: Record<JobStage, "neutral" | "accent" | "success"> = { open: "neutral", repaired: "accent", done: "success" };

const box: CSSProperties = { border: "1px solid var(--line)", borderRadius: 10 };
const panel: CSSProperties = { ...box, background: "var(--c-paper)", padding: "12px 16px", display: "flex", flexDirection: "column", gap: 12 };
const boxRow: CSSProperties = { ...box, padding: "10px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" };
const part: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };
const partHead: CSSProperties = { fontWeight: 600, fontSize: "var(--fs-14)" };
const sentence: CSSProperties = { margin: 0, fontSize: "var(--fs-13)", lineHeight: 1.5 };
const clip: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const footer: CSSProperties = { display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 12 };

/** Why a line has no job, and what can be done about it, in the line's dialog. */
function noJobWhy(r: SpendRow, jobsToChoose: number, mayChoose: boolean): string {
  if (r.canChooseJob && jobsToChoose > 0) {
    return mayChoose
      ? `No job named. Choose one of ${r.unitLabel ?? "the unit"}'s jobs: its cost then counts on the job, and the owner is charged through the job.`
      : "No job named. Choosing its job needs the right to write payment vouchers.";
  }
  if (r.canChooseJob) return "No repair job on this unit.";
  if (r.recovery) return "No job named. The owner pays it back on the claim instead, so it is not put on a job.";
  if (!r.unitId) return "No job named, and the line names no unit.";
  return "No job named.";
}

/** A receipt line, opened from its row with a double-click ("这个staffclaim 也要可以双击点开"), laid out as the payment
 *  is on Paid by finance: the line and its receipt's photos, its job, then what the owner pays and why. `onChoose` puts
 *  a line with no job on one of its unit's jobs, and says what went wrong, if anything. */
function SpendLineDialog({ r, choices, mayChoose, busy, onChoose, onClose }: {
  r: SpendRow; choices: JobChoice[]; mayChoose: boolean; busy: boolean;
  onChoose: (r: SpendRow, say: (problem: string | null) => void) => Promise<void>; onClose: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  /* While its job is being chosen, Esc leaves this dialog be: the choice box is not on the Esc stack, so Esc would close
     this dialog under it. */
  const [choosing, setChoosing] = useState(false);
  const pick = async () => {
    setChoosing(true);
    try { await onChoose(r, setProblem); } finally { setChoosing(false); }
  };
  const owner = ownerPays(r, choices.length);
  const facts: Array<[string, string]> = [["Date", fmtDate(r.spendDate)], ["Unit", r.unitLabel ?? "—"], ["Shop", r.shop ?? "—"], ["Handed in by", r.handedInBy || "—"]];
  const title = (
    <span>
      {r.receiptNo}
      <span style={{ marginLeft: 10, fontWeight: 400, fontSize: "var(--fs-12)", color: MUTED }}>Staff claim</span>
    </span>
  );
  return (
    <Modal title={title} onClose={() => { if (!choosing) onClose(); }} width="min(680px, 100%)" ariaLabel="Receipt line">
      <section aria-label="Line" style={panel}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, minWidth: 0 }}>
            <span style={{ fontWeight: 600, fontSize: "var(--fs-14)", lineHeight: 1.35 }}>{r.what ?? "Receipt line"}</span>
            <Badge tone={RECEIPT_TONE[r.status] ?? "neutral"} size="sm" caseless>{statusLabel(r.status)}</Badge>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
            <span className={styles.fieldLabel}>Amount</span>
            <span style={{ ...num, fontWeight: 700, fontSize: "var(--fs-18)" }}>{`RM ${fmtSenPlain(r.amountSen)}`}</span>
          </div>
        </div>
        {/* Each as wide as it needs, so a unit is never cut short; a long shop name is, and shows whole on hover. */}
        <dl style={{ display: "flex", flexWrap: "wrap", gap: "8px 32px", margin: 0 }}>
          {facts.map(([k, v]) => (
            <div key={k} style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, maxWidth: k === "Shop" ? 280 : "100%" }}>
              <dt className={styles.fieldLabel}>{k}</dt>
              <dd title={v} style={{ ...clip, margin: 0, fontSize: "var(--fs-13)" }}>{v}</dd>
            </div>
          ))}
        </dl>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
          <span className={styles.fieldLabel}>Receipt photos</span>
          {r.files.length > 0
            ? <FileButtons files={r.files} open={(fid, mime) => financeReceiptFileUrl(r.receiptId, fid, mime)} />
            : <span style={{ ...sentence, color: MUTED }}>No photo or file came with this receipt.</span>}
        </div>
      </section>

      <section aria-label="Job" style={part}>
        <span style={partHead}>Job</span>
        {r.jobId ? (
          <div style={boxRow}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              <span style={{ fontWeight: 600, fontSize: "var(--fs-13)" }}>{r.jobTitle ?? "A job no longer listed"}</span>
              {r.jobCharge && <Badge tone={STAGE_TONE[r.jobCharge.stage]} size="sm" caseless>{STAGE[r.jobCharge.stage]}</Badge>}
            </div>
            {CONTS_EMBEDDED && (
              <Button type="button" variant="secondary" className="h-8 px-3" onClick={() => openInPropertyOs(jobPath(r.jobId!))}>
                Open the job in Maintenance
              </Button>
            )}
          </div>
        ) : (
          <div style={boxRow}>
            <p style={{ ...sentence, flex: "1 1 280px" }}>{noJobWhy(r, choices.length, mayChoose)}</p>
            {r.canChooseJob && mayChoose && choices.length > 0 && (
              <Button type="button" variant="primary" className="h-8 px-3" disabled={busy || choosing} onClick={() => void pick()}>Choose job</Button>
            )}
          </div>
        )}
      </section>

      <section aria-label="What the owner pays" style={part}>
        <span style={partHead}>What the owner pays</span>
        <div style={{ ...box, padding: "10px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
          {owner.sen != null && <span style={{ ...num, fontWeight: 700, fontSize: "var(--fs-15)" }}>{`RM ${fmtSenPlain(owner.sen)}`}</span>}
          <p style={sentence}>{ownerPaysInFull(r, choices.length)}</p>
        </div>
      </section>

      {problem && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{problem}</div>}
      <div style={footer}><Button type="button" variant="secondary" onClick={onClose}>Close</Button></div>
    </Modal>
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
  const latest = useToday().slice(0, 7);
  const [month, setMonth] = useListMemory("maintenance-spend", "month", shiftMonth(latest, -1), isMonth);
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
  const [tab, setTab] = useListMemory<Tab>("maintenance-spend", "tab", "claims", oneOf("claims", "finance"));
  /* The receipt line open in its dialog, by its id: the dialog shows the line as the list now has it, so a job chosen
     there shows at once. */
  const [openLine, setOpenLine] = useState<string | null>(null);
  const lineOpen = openLine ? d?.rows.find((r) => r.lineId === openLine) ?? null : null;
  /* A line gone from the list (rejected meanwhile) closes its dialog for good. */
  useEffect(() => { if (openLine && d && !d.rows.some((r) => r.lineId === openLine)) setOpenLine(null); }, [d, openLine]);

  /** Puts a line with no job on the job chosen from its unit's jobs; `say` shows what went wrong, or clears it. */
  const pickJob = async (r: SpendRow, say: (problem: string | null) => void) => {
    const jobs = r.unitId ? choices[r.unitId] ?? [] : [];
    const jobId = await choose({
      title: `Which job is ${r.receiptNo}'s RM ${fmtSenPlain(r.amountSen)} for?`,
      body: `${r.unitLabel ?? "The unit"}${r.what ? `: ${r.what}` : ""}. Its cost then counts on the job, and the owner is charged through the job.`,
      options: jobs.map((j) => ({ value: j.id, label: j.title, detail: [j.reportedOn ? `Reported ${fmtDate(j.reportedOn)}` : null, STAGE[j.stage]].filter(Boolean).join(" · ") })),
    });
    if (!jobId) return;
    say(null);
    try { await link.mutateAsync({ lineId: r.lineId, jobId }); }
    catch (e) { say(userErrorText(e, "Not saved. Try again.")); }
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
      key: "date", label: "Date", render: (r) => <span style={num}>{fmtDate(r.spendDate)}</span>, getValue: (r) => r.spendDate,
      filterType: "date", dateValue: (r) => r.spendDate,
    },
    { key: "unit", label: "Unit", render: (r) => (r.unitLabel ? <span style={{ whiteSpace: "nowrap", fontWeight: 600 }}>{r.unitLabel}</span> : dash), getValue: (r) => r.unitLabel ?? "" },
    {
      key: "job", label: "Job", width: "240px",
      render: (r) => (
        <JobCell r={r} choices={r.unitId ? choices[r.unitId] ?? [] : []} mayChoose={mayChoose} busy={link.isPending}
          onChoose={(x) => void pickJob(x, (p) => setProblem(p && `${x.receiptNo}: ${p}`))} />
      ),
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
          <span onDoubleClick={keepInRow}>
            <FileButtons compact files={r.files} open={(fid, mime) => financeReceiptFileUrl(r.receiptId, fid, mime)} />
          </span>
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
    { key: "date", label: "Date", width: "100px", render: (r) => <span style={num}>{fmtDate(r.date)}</span>, getValue: (r) => r.date, filterType: "date", dateValue: (r) => r.date },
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
          ? `${monthName(month)}. What staff spent on maintenance, one line per receipt line, by the day on the receipt. Double-click a line to open it.`
          : `${monthName(month)}. What finance paid itself on ${finance?.account ?? "650-0120"}, one line per ledger line, by the day in the ledger. Double-click a payment to open it and charge its owners.`}
        actions={(
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <button type="button" style={button} aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
            <label className={styles.field} style={{ minWidth: 160 }}>
              <span className={styles.fieldLabel}>Month</span>
              <input type="month" value={month} max={latest} aria-label="Month" className={styles.fieldInput}
                onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} />
            </label>
            <button type="button" style={button} aria-label="Next month" disabled={month >= latest} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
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
            onRowDoubleClick={(r) => setOpenLine(r.lineId)}
            clientSearch={{ placeholder: "Unit, job, shop or receipt" }}
          />
          <p style={note}>
            Receipts handed in for a maintenance job (the job's Claim box), or put on Maintenance (the Receipts page). Rejected
            and replaced receipts are left out. A receipt kept on a job only as a photo or a file has no amount, so it is not
            here: ask for it to be handed in from the job's Claim box. What the owner pays is set in the job: open it, set Who
            pays, the amount and the billing date, then mark it Done. A line with no job: choose its job, so its cost and the
            owner's charge go through the job. Double-click a line to open it: its receipt's photos, its job, and what the
            owner pays and why.
          </p>
        </div>
      )}

      {tab === "finance" && (
        <div role="tabpanel" aria-label="Paid by finance" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {!financeListed && (
            <p role="status" style={note}>Listed from November 2026. Until October, AutoCount and the owner workbook settled what owners paid back.</p>
          )}
          {finance?.listed && !finance.ready && (
            <p role="status" style={note}>Owners cannot be charged here yet: IT still has a system update to do.</p>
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

      {lineOpen && (
        <SpendLineDialog
          key={lineOpen.lineId}
          r={lineOpen}
          choices={lineOpen.unitId ? choices[lineOpen.unitId] ?? [] : []}
          mayChoose={mayChoose}
          busy={link.isPending}
          onChoose={pickJob}
          onClose={() => setOpenLine(null)}
        />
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
