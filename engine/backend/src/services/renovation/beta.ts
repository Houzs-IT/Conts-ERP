/* Beta project workspace, bundle A (owner, 23 Oct 2026; routes/renovationBeta.ts). Pure rules: input checks for
   the bodies, the defect repair loop, and the instalment status of the payments strip. No database here. */

import type { BillingView } from "../../scm/lib/renovation-billing";
import { normTrigger } from "./billing";

export type BetaRefusal<T> = { ok: true; value: T } | { ok: false; error: string; message: string };
const no = (error: string, message: string): { ok: false; error: string; message: string } => ({ ok: false, error, message });

export const BETA_TRADES = ["carpenter", "electrician", "plumber", "painter", "plaster", "hacking", "aircon", "tiler", "other"] as const;
export type BetaTrade = (typeof BETA_TRADES)[number];
export const BETA_REMINDER_KINDS = ["client_approval", "client_answer", "defect", "payment"] as const;
export type BetaReminderKind = (typeof BETA_REMINDER_KINDS)[number];

export const DEFECT_DESCRIPTION_MAX = 1000;
export const DEFECT_LOCATION_MAX = 120;
export const BETA_NOTE_MAX = 500;
export const BETA_REMINDER_MAX = 1000;
export const BETA_DEFAULT_3D_DAYS = 10;
export const BETA_DEFAULT_2D_DAYS = 12;

type Json = Record<string, unknown>;
const isTrade = (x: unknown): x is BetaTrade => typeof x === "string" && (BETA_TRADES as readonly string[]).includes(x);
const isReminderKind = (x: unknown): x is BetaReminderKind => typeof x === "string" && (BETA_REMINDER_KINDS as readonly string[]).includes(x);

/** A real calendar day written YYYY-MM-DD (2026-02-31 is refused). */
export function isIsoDay(x: unknown): x is string {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(`${x}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x;
}

const text = (x: unknown, max: number): string | null => {
  if (x == null) return null;
  const s = String(x).trim();
  return s ? s.slice(0, max) : null;
};

/** A photo must be one this project's own uploads wrote (renovation/<id>/...). */
function photoKeyOk(key: string, projectId: number): boolean {
  const prefix = `renovation/${projectId}/`;
  return key.startsWith(prefix) && key.length > prefix.length;
}

export interface DefectReportInput {
  location: string | null;
  description: string;
  trade: BetaTrade | null;
  dueDate: string | null;
  photoKey: string;
}

export function cleanDefectReport(b: Json, projectId: number): BetaRefusal<DefectReportInput> {
  const description = text(b.description, DEFECT_DESCRIPTION_MAX);
  if (!description) return no("description_required", "Say what is wrong.");
  const photoKey = typeof b.photoKey === "string" ? b.photoKey.trim() : "";
  if (!photoKey) return no("photo_required", "Add a photo of the problem.");
  if (!photoKeyOk(photoKey, projectId)) return no("invalid_photo_key", "That photo does not belong to this project.");
  if (b.trade != null && b.trade !== "" && !isTrade(b.trade)) return no("trade_invalid", "Pick who fixes it from the list.");
  if (b.dueDate != null && b.dueDate !== "" && !isIsoDay(b.dueDate)) return no("date_invalid", "Give the fix-by date as YYYY-MM-DD.");
  return {
    ok: true,
    value: {
      location: text(b.location, DEFECT_LOCATION_MAX),
      description,
      trade: isTrade(b.trade) ? b.trade : null,
      dueDate: typeof b.dueDate === "string" && b.dueDate !== "" ? b.dueDate : null,
      photoKey,
    },
  };
}

export function cleanDefectFixed(b: Json, projectId: number): BetaRefusal<{ afterPhotoKey: string | null }> {
  if (b.afterPhotoKey == null || b.afterPhotoKey === "") return { ok: true, value: { afterPhotoKey: null } };
  if (typeof b.afterPhotoKey !== "string" || !photoKeyOk(b.afterPhotoKey.trim(), projectId)) {
    return no("invalid_photo_key", "That photo does not belong to this project.");
  }
  return { ok: true, value: { afterPhotoKey: b.afterPhotoKey.trim() } };
}

export function cleanDefectRedo(b: Json): BetaRefusal<{ note: string | null }> {
  if (b.note != null && typeof b.note !== "string") return no("note_invalid", "The note must be text.");
  return { ok: true, value: { note: text(b.note, BETA_NOTE_MAX) } };
}

/** open = still to fix, fixed = marked fixed and waiting for the check, closed = checked and done. */
export type DefectState = "open" | "fixed" | "closed";
export interface DefectFlags { fixedAt: unknown; closedAt: unknown }
export type DefectMove = "fixed" | "redo" | "close";

export function defectState({ fixedAt, closedAt }: DefectFlags): DefectState {
  if (closedAt != null) return "closed";
  return fixedAt != null ? "fixed" : "open";
}

/** null when the move is allowed, else the 409 answer. */
export function defectMoveRefusal(move: DefectMove, flags: DefectFlags): { error: string; message: string } | null {
  const state = defectState(flags);
  if (state === "closed") return { error: "defect_closed", message: "This problem is already closed." };
  if (move === "fixed" && state === "fixed") return { error: "already_fixed", message: "This problem is already marked fixed." };
  if (move === "redo" && state !== "fixed") return { error: "not_fixed", message: "Only a problem marked fixed can be sent back." };
  return null;
}

export interface DesignSentInput { sentOn: string; dueOn: string | null }

/** `today` is the Malaysian day (todayMyt): a record cannot be dated after it. */
export function cleanDesignSent(b: Json, today: string): BetaRefusal<DesignSentInput> {
  if (!isIsoDay(b.sentOn)) return no("date_invalid", "Give the day it was sent as YYYY-MM-DD.");
  if (b.sentOn > today) return no("date_in_future", "The sent day cannot be in the future.");
  if (b.dueOn == null || b.dueOn === "") return { ok: true, value: { sentOn: b.sentOn, dueOn: null } };
  if (!isIsoDay(b.dueOn)) return no("date_invalid", "Give the day the answer is due as YYYY-MM-DD.");
  if (b.dueOn < b.sentOn) return no("due_before_sent", "The answer cannot be due before the day it was sent.");
  return { ok: true, value: { sentOn: b.sentOn, dueOn: b.dueOn } };
}

export interface DesignApprovalInput { approvedOn: string; approvedByName: string; note: string | null }

export function cleanDesignApproval(b: Json, today: string): BetaRefusal<DesignApprovalInput> {
  if (!isIsoDay(b.approvedOn)) return no("date_invalid", "Give the approval day as YYYY-MM-DD.");
  if (b.approvedOn > today) return no("date_in_future", "The approval day cannot be in the future.");
  const approvedByName = text(b.approvedByName, 120);
  if (!approvedByName) return no("name_required", "Say who approved it.");
  if (b.note != null && typeof b.note !== "string") return no("note_invalid", "The note must be text.");
  return { ok: true, value: { approvedOn: b.approvedOn, approvedByName, note: text(b.note, BETA_NOTE_MAX) } };
}

export interface BetaSettingsInput { design3dDays: number; design2dDays: number }

export function cleanBetaSettings(b: Json): BetaRefusal<BetaSettingsInput> {
  const days = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 365;
  if (!days(b.design3dDays) || !days(b.design2dDays)) return no("days_invalid", "Give whole days from 1 to 365.");
  return { ok: true, value: { design3dDays: b.design3dDays, design2dDays: b.design2dDays } };
}

export interface BetaReminderInput { kind: BetaReminderKind; text: string }

export function cleanBetaReminder(b: Json): BetaRefusal<BetaReminderInput> {
  if (!isReminderKind(b.kind)) return no("kind_invalid", "Pick what the reminder is about.");
  const msg = typeof b.text === "string" ? b.text.trim() : "";
  if (!msg) return no("text_required", "The reminder needs its message.");
  if (msg.length > BETA_REMINDER_MAX) return no("text_too_long", `A reminder can be up to ${BETA_REMINDER_MAX} characters.`);
  return { ok: true, value: { kind: b.kind, text: msg } };
}

/** "2D v3", the label the timeline and the Drawings tab use for one design file. */
export function designLabel(kind: string, version: number): string {
  return `${kind === "2d" ? "2D" : kind === "3d" ? "3D" : "File"} v${version}`;
}

export type InstalmentStatus = "paid" | "billed" | "not_billed";

/** paid = a bill exists and what was received covers it; billed = a bill exists, not fully paid; not_billed = no bill. */
export function instalmentStatus(bill: { amountSen: number; paidSen: number } | null): InstalmentStatus {
  if (!bill) return "not_billed";
  return bill.paidSen >= bill.amountSen ? "paid" : "billed";
}

export type StepMoney = "received" | "recorded";

// Customers round a transfer down to the ringgit (RM 7,261.00 for RM 7,261.35): the sen stay owed, the step moves on.
const STEP_SHORTFALL_LIMIT_SEN = 100;

export function stepMoneyOf(i: Pick<BetaInstalment, "amountSen" | "paidSen" | "status" | "waitingSen">): StepMoney | null {
  if (i.amountSen <= 0) return null;
  const covers = (sen: number): boolean => sen > 0 && i.amountSen - sen < STEP_SHORTFALL_LIMIT_SEN;
  if (i.status === "paid" || covers(i.paidSen)) return "received";
  return covers(i.paidSen + (i.waitingSen ?? 0)) ? "recorded" : null;
}

const SECOND_PAYMENT_SEQ = 2;

export function secondPaymentMoney(received: number, recorded: number): StepMoney | null {
  if (received >= SECOND_PAYMENT_SEQ) return "received";
  return received + recorded >= SECOND_PAYMENT_SEQ ? "recorded" : null;
}

export function countStepMoney(instalments: readonly BetaInstalment[]): Record<StepMoney, number> {
  const counts: Record<StepMoney, number> = { received: 0, recorded: 0 };
  for (const i of instalments) {
    const money = stepMoneyOf(i);
    if (money) counts[money] += 1;
  }
  return counts;
}

export interface BetaInstalment {
  seq: number; label: string; amountSen: number; paidSen: number; status: InstalmentStatus; stageCode: string | null; trigger: string;
  /** The day the money for this payment was recorded on the sales order; null when not received yet. */
  paidOn?: string | null;
  method?: string | null;
  /** Renovation: money recorded for this instalment that finance has not confirmed yet (not in paidSen). */
  waitingSen?: number;
  stepMoney?: StepMoney;
  /** Renovation: invoiced by AutoCount before go-live; paidBeforeGoLive = paid in full there (chew, 23 Nov 2026). */
  billedBeforeGoLive?: boolean;
  paidBeforeGoLive?: boolean;
}
/** One payment recorded on the sales order (scm.mfg_sales_order_payments), oldest first. `confirmed` false = finance
    has not confirmed it yet (its official receipt is a draft); absent = counted as received. */
export interface BetaReceipt { paidOn: string; amountSen: number; method: string | null; confirmed?: boolean }
export type BetaPayments =
  | { state: "hidden" }
  | { state: "none" }
  | { state: "ok"; docNo?: string; contractSen: number; receivedSen: number; waitingSen?: number; instalments: BetaInstalment[] };

/** A sales order is set up with four payments (owner, 24 Oct 2026); more appear when more money is recorded. */
export const PAYMENT_SLOTS = 4;

const ORD = ["1st", "2nd", "3rd", "4th"];
const slotLabel = (seq: number): string => `${ORD[seq - 1] ?? `${seq}th`} payment`;

/** The payments strip of a project's sales order. A renovation contract has its instalment schedule (billingView), and
    the money recorded on the order fills those instalments in order. Any other sales order is four payments, each
    filled by one recorded payment, oldest first. null so = no live sales order. */
export function paymentsOf(view: BillingView | null, so?: { docNo: string; totalSen: number; receipts: readonly BetaReceipt[] } | null): BetaPayments {
  if (!view && !so) return { state: "none" };
  const receipts = (so?.receipts ?? []).filter((r) => r.amountSen > 0);
  const recordedSen = receipts.reduce((s, r) => s + r.amountSen, 0);
  const docNo = so ? { docNo: so.docNo } : {};
  if (!view) {
    const n = Math.max(PAYMENT_SLOTS, receipts.length);
    return {
      state: "ok", ...docNo, contractSen: so?.totalSen ?? 0, receivedSen: recordedSen,
      instalments: Array.from({ length: n }, (_, i): BetaInstalment => {
        const r = receipts[i];
        return {
          seq: i + 1, label: slotLabel(i + 1), amountSen: r?.amountSen ?? 0, paidSen: r?.amountSen ?? 0, status: r ? "paid" : "not_billed",
          stageCode: null, trigger: "manual", paidOn: r?.paidOn ?? null, method: r?.method ?? null,
        };
      }),
    };
  }
  /* A renovation contract counts only money finance has confirmed (chew, 21 Nov 2026; SOP 4.2): the confirmed money on
     the order fills the instalments in order, after what each invoice holds itself; money not confirmed yet fills
     them the same way as waitingSen, never as paid. */
  const confirmedReceipts = receipts.filter((r) => r.confirmed !== false);
  const confirmedSen = confirmedReceipts.reduce((s, r) => s + r.amountSen, 0);
  /* What AutoCount was paid before go-live (renovation-billing): the instalments its invoicing covers hold it, and the
     order payments dated before go-live are inside it (bglOnOrder), so they fill nothing again. */
  const bgl = Math.max(0, Number(view.paidBeforeGoLiveSen) || 0);
  const bglOnOrder = Math.min(Math.max(0, Number(view.orderPaidBeforeGoLiveSen) || 0), bgl);
  const bglExtra = bgl - bglOnOrder;
  const invoiceHeldSen = Math.max(0, view.receivedSen - view.orderPaidSen - bglExtra);
  /* A contract credit note lowered the order total, so it fills the instalments too; without it they add up to more
     than the order (click sweep F6b, 21 Nov 2026). */
  /* What AutoCount collected beyond the instalments its invoicing covers (all of it on a contract AutoCount never
     invoiced: chew, 30 Nov 2026, ASTRUM R-16-22) fills the instalments in order, as money on the order does. */
  /* The instalment AutoCount invoiced only part of holds its part too, or it is counted again (finance, 9 Dec 2026). */
  const bglHeld = view.instalments.reduce((s, i) => s + (!i.bill && i.billedBeforeGoLive === true
    ? Math.max(0, Number(i.paidBeforeGoLiveSen) || 0)
    : Math.min(Math.max(0, Number(i.paidBeforeGoLiveSen) || 0), Math.max(0, Number(i.beforeGoLiveSen) || 0))), 0);
  const bglLeft = Math.max(0, bglExtra - bglHeld);
  let pool = Math.max(0, (so ? confirmedSen : view.orderPaidSen) - bglOnOrder) + bglLeft + (Number.isFinite(view.creditedSen) ? Math.max(0, view.creditedSen) : 0);
  let waitingPool = so ? receipts.filter((r) => r.confirmed === false).reduce((s, r) => s + r.amountSen, 0) : view.orderWaitingSen;
  const waitingTotalSen = view.waitingSen - view.orderWaitingSen + waitingPool;
  let seen = bglOnOrder;
  return {
    state: "ok", ...docNo,
    contractSen: view.revisedContractSen,
    receivedSen: Math.max(view.receivedSen, invoiceHeldSen + bglExtra + confirmedSen),
    ...(waitingTotalSen > 0 ? { waitingSen: waitingTotalSen } : {}),
    instalments: view.instalments.map((i): BetaInstalment => {
      const bill = i.bill ? { amountSen: i.bill.amountSen, paidSen: i.bill.kind === "INVOICE" ? i.bill.paidSen : 0 } : null;
      /* Covered by AutoCount's invoicing: its share of it, billed there, paid there as far as paidBeforeGoLiveSen goes. */
      const before = !bill && i.billedBeforeGoLive === true;
      const amountSen = bill ? bill.amountSen : before ? Number(i.beforeGoLiveSen) || 0 : i.amountSen;
      const paidBefore = before ? Math.min(Number(i.paidBeforeGoLiveSen) || 0, amountSen) : 0;
      let paidSen = bill?.paidSen ?? paidBefore;
      let status: InstalmentStatus = before ? (amountSen > 0 && paidSen >= amountSen ? "paid" : "billed") : instalmentStatus(bill);
      if (status !== "paid" && pool > 0 && amountSen > 0) {
        const take = Math.min(pool, amountSen - paidSen);
        pool -= take;
        paidSen += take;
        if (paidSen >= amountSen) status = "paid";
      }
      let waitingSen = i.bill?.kind === "INVOICE" ? Math.min(i.bill.waitingSen, Math.max(0, amountSen - paidSen)) : 0;
      if (waitingPool > 0 && amountSen - paidSen - waitingSen > 0) {
        const take = Math.min(waitingPool, amountSen - paidSen - waitingSen);
        waitingPool -= take;
        waitingSen += take;
      }
      // The receipt that completed this instalment gives its date: the first one whose running total covers it.
      let paidOn: string | null = null;
      let method: string | null = null;
      if (before && paidBefore > 0) method = "autocount";
      if (status === "paid" && amountSen > 0 && amountSen > paidBefore) {
        seen += amountSen - paidBefore;
        let run = 0;
        for (const r of confirmedReceipts) { run += r.amountSen; if (run >= seen) { paidOn = r.paidOn; method = r.method; break; } }
      }
      const stepMoney = status === "paid" ? null : stepMoneyOf({ amountSen, paidSen, status, waitingSen });
      return {
        seq: i.seq,
        label: i.label || `Instalment ${i.seq}`,
        amountSen,
        paidSen,
        status,
        stageCode: i.stageCode,
        trigger: normTrigger(i.trigger),
        paidOn,
        method,
        ...(waitingSen > 0 ? { waitingSen } : {}),
        ...(stepMoney ? { stepMoney } : {}),
        ...(before ? { billedBeforeGoLive: true, ...(paidBefore >= amountSen && amountSen > 0 ? { paidBeforeGoLive: true } : {}) } : {}),
      };
    }),
  };
}
