// Document cancellation approval — pure state machine + guards.
//
// THE OWNER, 2026-09-08: 「SO 和 PO 取消的话需要 approval 2 层 — 已经输入原因」,
// then the same day: 「只有 SO 需要 sales director approval, PO 不需要 … PO 只要
// Purchaser 一个审批」, on 2026-09-09: 「PO cancelled 不需要审批，只需要 remark
// 原因取消」, and on 2026-09-14: 「DO cancel need pop out window for reason」.
// So the depth is PER DOCUMENT:
//
//   Sales Order      reason → cancel                        (NO signature at all)
//   Purchase Order   reason → cancel                        (NO signature at all)
//   Delivery Order   reason → cancel                        (NO signature at all)
//
// The Sales Order, the Purchase Order and the Delivery Order are therefore REASON-ONLY documents: the
// cancel runs on the spot, and what the flow still guarantees is that it cannot
// run without the person saying why. That reason is no weaker for having no
// approver — it is mandatory on the cancel call itself (the guard in
// routes/document-cancel-routes.ts), so no surface can skip it, and it is
// recorded in the same ledger the earlier approvals wrote to.
//
// Where signatures ARE required, the signer is never the requester, and on the
// Sales Order the two signers are two different people. Only then may the
// document's existing cancel route run.
//
// This file is the RULES and nothing else — no DB, no I/O — so the route
// handlers (routes/document-cancel-routes.ts), the execution guard in front of
// the two cancel endpoints, and the tests all read the same table. The
// notification service (services/cancelRequestNotify.ts) holds the permission
// keys as literals rather than importing this file (a Houzs-side service must
// not pull the SCM bundle in); its test asserts the two tables agree.
//
// WHY A REQUEST ROW AND NOT A STATUS. `PENDING_CANCEL` on the document would be
// an enum value Postgres can never drop, would turn the document's status
// column into a laundry (so-lifecycle-guards.ts documents exactly how ON_HOLD
// became one), and could not remember a refused request beside the next one.
// A request is a row in scm.document_cancel_requests; the document's status is
// never touched until the cancel itself runs.

export const CANCEL_DOC_TYPES = ['SO', 'PO', 'DO'] as const;
export type CancelDocType = (typeof CANCEL_DOC_TYPES)[number];

export const isCancelDocType = (v: unknown): v is CancelDocType =>
  (CANCEL_DOC_TYPES as readonly unknown[]).includes(v);

const NOUN: Record<CancelDocType, string> = { SO: 'sales order', PO: 'purchase order', DO: 'delivery order' };

export const cancelDocNoun = (docType: string): string => (isCancelDocType(docType) ? NOUN[docType] : 'document');

/** Does a STATUS-route body ask for the cancel? Read exactly the way both status
 *  handlers normalise it — `String(body.status).trim().toUpperCase()` in
 *  patchMfgSalesOrderStatusHandler and patchDeliveryOrderStatusHandler — because
 *  the guard and the handler must agree on what a cancel IS. The guard used to
 *  upper-case without trimming, so "CANCELLED " passed it as some other
 *  transition and the handler then cancelled the Sales Order with no signature
 *  (docs/bugs/0893-a-sales-order-cancel-with-a-space-after-cancelled-skipped-bo.md).
 *  `String()` and not a typeof check for the same reason: the handlers coerce,
 *  so `["CANCELLED"]` is a cancel to them too. */
export const asksToCancel = (status: unknown): boolean =>
  String(status ?? '').trim().toUpperCase() === 'CANCELLED';

export type CancelRequestStatus =
  | 'REQUESTED'
  | 'L1_APPROVED'
  | 'APPROVED'
  | 'EXECUTED'
  | 'REJECTED'
  | 'WITHDRAWN';

export const OPEN_CANCEL_STATUSES: readonly CancelRequestStatus[] = ['REQUESTED', 'L1_APPROVED', 'APPROVED'];

export const isOpenCancelStatus = (s: string | null | undefined): boolean =>
  OPEN_CANCEL_STATUSES.includes(String(s ?? '') as CancelRequestStatus);

export type ApprovalLevel = 1 | 2;

/** How many signatures each document needs. ZERO is a real answer: the Purchase
 *  Order takes none (owner 2026-09-09) and neither does the Delivery Order (owner
 *  2026-09-14) — each is gated on its reason alone. Kept separate from
 *  ApprovalLevel, which is the level a signature SIGNS and can never be 0. */
export type RequiredSignatures = 0 | 1 | 2;

export const APPROVAL_LEVELS: Record<CancelDocType, RequiredSignatures> = { SO: 0, PO: 0, DO: 0 };

export const levelsFor = (docType: CancelDocType): RequiredSignatures => APPROVAL_LEVELS[docType];

export const isReasonOnly = (docType: CancelDocType): boolean => levelsFor(docType) === 0;

/** The permission key that signs each level, per document. Declared in
 *  services/permissions.ts; Owner + IT Admin + Managing Director pass via `*`,
 *  everyone else through the Roles matrix. The Purchase Order and the Delivery
 *  Order sign nothing, so they have NO key — `approveKeysFor('PO')` is empty,
 *  and every approve / reject path on such a row fails closed through that
 *  rather than through a second rule that could disagree with APPROVAL_LEVELS. */
export const CANCEL_APPROVE_KEY: Record<CancelDocType, Partial<Record<ApprovalLevel, string>>> = {
  SO: {},
  PO: {},
  DO: {},
};

export function approveKeyFor(docType: string, level: ApprovalLevel): string | null {
  if (!isCancelDocType(docType)) return null;
  return CANCEL_APPROVE_KEY[docType][level] ?? null;
}

export function approveKeysFor(docType: string): string[] {
  return [approveKeyFor(docType, 1), approveKeyFor(docType, 2)].filter((k): k is string => k != null);
}

export function pendingLevel(status: string | null | undefined): ApprovalLevel | null {
  if (status === 'REQUESTED') return 1;
  if (status === 'L1_APPROVED') return 2;
  return null;
}

export function statusAfterApproval(docType: CancelDocType, level: ApprovalLevel): CancelRequestStatus {
  return level >= levelsFor(docType) ? 'APPROVED' : 'L1_APPROVED';
}

export const isFinalLevel = (docType: CancelDocType, level: ApprovalLevel): boolean => level >= levelsFor(docType);

export function signaturesGiven(docType: CancelDocType, status: string | null | undefined): number {
  if (status === 'L1_APPROVED') return 1;
  if (status === 'APPROVED' || status === 'EXECUTED') return levelsFor(docType);
  return 0;
}

export const MIN_REASON_CHARS = 5;
export const MAX_REASON_CHARS = 1000;

export type Refusal = { error: string; message: string };

export function readReason(v: unknown): { ok: true; reason: string } | { ok: false; refusal: Refusal } {
  const text = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (text.length < MIN_REASON_CHARS) {
    return { ok: false, refusal: { error: 'reason_required', message: `Give a reason the approvers can act on — at least ${MIN_REASON_CHARS} characters.` } };
  }
  if (text.length > MAX_REASON_CHARS) {
    return { ok: false, refusal: { error: 'reason_too_long', message: `Reason too long (${MAX_REASON_CHARS} characters max).` } };
  }
  return { ok: true, reason: text };
}

export function cancelNeedsApproval(docType: CancelDocType, docStatus: string | null | undefined): boolean {
  if (isReasonOnly(docType)) return false;
  const s = String(docStatus ?? '').toUpperCase();
  if (s === 'DRAFT') return false;
  return true;
}

export function cancelRequestRefusal(docType: CancelDocType, docStatus: string | null | undefined): Refusal | null {
  const noun = NOUN[docType];
  if (isReasonOnly(docType)) {
    return { error: 'no_approval_needed', message: `A ${noun} is cancelled directly — give the reason on the cancel itself.` };
  }
  const s = String(docStatus ?? '').toUpperCase();
  if (s === 'CANCELLED') return { error: 'already_cancelled', message: `This ${noun} is already cancelled.` };
  if (s === 'CLOSED') return { error: 'closed', message: `A closed ${noun} cannot be cancelled.` };
  if (s === 'RECEIVED') return { error: 'cannot_cancel', message: 'A fully received purchase order cannot be cancelled.' };
  if (s === 'DRAFT') {
    return { error: 'draft_is_discarded', message: 'A draft sales order is discarded, not cancelled — use Discard draft.' };
  }
  return null;
}

export type Signer = {
  userId: number | null | undefined;
  holds: (perm: string) => boolean;
};

export type CancelRequestLike = {
  doc_type: string;
  status: string;
  requested_by: number | null;
  l1_by?: number | null;
};

export type GateRefusal = Refusal & { httpStatus: 403 | 409 };

const same = (a: number | null | undefined, b: number | null | undefined): boolean =>
  a != null && b != null && Number(a) === Number(b);

/** Refuse an approve, or return the level it will sign. Nobody signs their own
 *  request, and on a two-level document the level-2 signer may not be the
 *  level-1 signer — a wildcard grant does not lift either rule. */
export function approvalRefusal(req: CancelRequestLike, signer: Signer): { level: ApprovalLevel } | { refusal: GateRefusal } {
  const level = pendingLevel(req.status);
  if (level == null) {
    return { refusal: { httpStatus: 409, error: 'not_pending', message: `This request is ${req.status.toLowerCase().replace('_', ' ')} and is not waiting for a signature.` } };
  }
  if (same(signer.userId, req.requested_by)) {
    return { refusal: { httpStatus: 403, error: 'self_approval', message: 'You raised this request — someone else has to approve it.' } };
  }
  if (level === 2 && same(signer.userId, req.l1_by)) {
    return { refusal: { httpStatus: 403, error: 'same_signer', message: 'You already gave the level-1 approval — level 2 must be a different person.' } };
  }
  const key = approveKeyFor(req.doc_type, level);
  if (!key) {
    return { refusal: { httpStatus: 409, error: 'not_pending', message: `This ${cancelDocNoun(req.doc_type)} has no level-${level} approval.` } };
  }
  if (!signer.holds(key)) {
    const noun = cancelDocNoun(req.doc_type);
    const message = levelsFor(req.doc_type as CancelDocType) > 1
      ? `You do not have permission to give the level-${level} approval for cancelling this ${noun}.`
      : `You do not have permission to approve cancelling this ${noun}.`;
    return { refusal: { httpStatus: 403, error: 'approve_forbidden', message } };
  }
  return { level };
}

export function rejectRefusal(req: CancelRequestLike, signer: Signer): GateRefusal | null {
  if (pendingLevel(req.status) == null) {
    return { httpStatus: 409, error: 'not_pending', message: 'This request is no longer waiting for approval.' };
  }
  if (!holdsAnyApproveKey(req.doc_type, signer)) {
    return { httpStatus: 403, error: 'reject_forbidden', message: 'Only a cancellation approver can reject this request.' };
  }
  return null;
}

export function withdrawRefusal(req: CancelRequestLike, signer: Signer): GateRefusal | null {
  if (!isOpenCancelStatus(req.status)) {
    return { httpStatus: 409, error: 'not_open', message: 'This request is already closed.' };
  }
  if (!same(signer.userId, req.requested_by) && !holdsAnyApproveKey(req.doc_type, signer)) {
    return { httpStatus: 403, error: 'withdraw_forbidden', message: 'Only the person who raised this request, or an approver, can withdraw it.' };
  }
  return null;
}

export function holdsAnyApproveKey(docType: string, signer: Pick<Signer, 'holds'>): boolean {
  return approveKeysFor(docType).some((k) => signer.holds(k));
}

export function executionRefusal(docType: CancelDocType, open: { status: string } | null | undefined): Refusal | null {
  if (isReasonOnly(docType)) return null;
  const total = levelsFor(docType);
  const noun = total > 1 ? 'two approvals' : 'an approval';
  if (!open) {
    return { error: 'cancel_approval_required', message: `Cancelling needs ${noun} first — request the cancellation and give a reason.` };
  }
  if (open.status === 'APPROVED') return null;
  const given = signaturesGiven(docType, open.status);
  return {
    error: 'cancel_approval_required',
    message: `Cancelling needs ${noun} first (${given} of ${total} given).`,
  };
}
