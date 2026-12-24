// ----------------------------------------------------------------------------
// autocount-requeue — re-attempt a document the write-back REFUSED, once the
// reason for the refusal has been fixed.
//
// THE GAP THIS CLOSES. A document the composer declines to send is written as a
// `skipped` outbox row carrying the reason (noteReadFailure, autocount-outbox.ts).
// That row is TERMINAL, and fixing its cause does not bring the document back:
//
//   • enqueueSoCreate / enqueuePoCreate are called from exactly two places each
//     — the create, and the DRAFT -> live transition. An ordinary edit is
//     neither, so re-saving the order does not re-attempt the create.
//   • enqueueEdit bails on `if (!composed.linkedAcDocNo) return false;` — a
//     document that never reached AutoCount has no counterpart to edit, so
//     editing it silently does nothing.
//
// Measured on production 2026-08-13: HC-SO-2608-001 (ItemCodeError) and
// HC-SO-2608-002 (MissingLocationError) had been sitting `skipped` since their
// save, with the queue holding no other rows at all. The second one's cause was
// already fixed — the order now carries a sales_location — and it still was not
// going anywhere. Nothing in the ERP could re-ask the question.
//
// WHAT THIS IS NOT: a second composer. It does not read the old payload and it
// does not build a new one. It calls the SAME enqueueSoCreate / enqueuePoCreate
// the route calls, against the document AS IT IS NOW, and reports what they
// answered. If the composer has learned a new refusal since, this tool learns it
// on the same day, because there is only one of them.
//
// SCOPE — creates only, and the reason is not laziness:
//
//   create_so / create_po  RECOVERABLE HERE, and nowhere else. No route path
//                          re-attempts a create for a document that already
//                          exists, so without this the row is a dead end.
//   edit                   NOT here. The document IS in AutoCount (an edit is
//                          only composed when linked_ac_docno is set), so the
//                          documented remedy — fix the cause, save the document
//                          again — genuinely re-queues it. Re-queueing it from
//                          here would be strictly WORSE: the original edit may
//                          have carried `retire` entries for lines the save
//                          hard-deleted (§7a), that list is not recoverable from
//                          a skipped row whose payload is `{}`, and an edit
//                          missing them leaves those lines live and transferable
//                          in the account book.
//   transfers              SPLIT BY WHO REFUSED, since 2026-08-16. See below.
//
// Those rows are still REPORTED, with why they are not re-queueable, because a
// tool that silently ignores two thirds of the backlog teaches the operator the
// backlog is smaller than it is.
//
// WHO REFUSED IT — the one question that decides a transfer (2026-08-16)
// ---------------------------------------------------------------------
// A transfer op (so_to_do, po_to_gr, do_to_iv, gr_to_pi, so_to_po) used to be
// refused here unconditionally, on this reasoning: a parentless DO/GR/IV/PI can
// never exist in AutoCount at all, a merged conversion has no AutoCount shape,
// and a DtlKey-subset refusal is fixed by the line-key backfill and then
// re-raising the document.
//
// All three of those are true and all three are still refused. What the blanket
// rule missed is that they are the same KIND of refusal as each other and a
// different kind from the one that actually filled the queue: they are
// properties of the DOCUMENT, and a document does not change because somebody
// rebuilt a Windows box. A refusal by the SERVICE does — it stops being true the
// moment the service is replaced, and rebuilding the shop-floor host is routine
// here. Under the blanket rule every host fix needed hand-surgery on the outbox.
//
// THE DISCRIMINATOR IS RECORDED, not asserted. It is the row's own `status`,
// corroborated by its own `payload`, and the two are independent by
// construction:
//
//   skipped + payload {body:{}}   ALL THREE unrecoverable shapes, and nothing
//                                 else. Every one of them is written by
//                                 recordConvertSkipped (directly for a merged
//                                 conversion, through recordParentlessCreate for
//                                 a parentless one, and from
//                                 readConvertSourceKeys's `refuse` for the
//                                 DtlKey subset), which hard-codes
//                                 `status: 'skipped'` and `payload: {body: {}}`.
//                                 The row never reached the drain, so the
//                                 service has never seen this document and
//                                 cannot be what refused it. REFUSED.
//   failed  + a composed payload  Only dispatchOne writes `failed`, and it is
//                                 reached only from a `pending` row, which for a
//                                 transfer op is only ever written by
//                                 enqueueConvert's success path. So the ERP
//                                 composed it, the queue sent it, and the
//                                 SERVICE answered. RE-SENDABLE.
//
// Both conditions are required, and requiring both is what makes this safe
// against a path nobody has written yet: a `failed` row with an empty payload
// has nothing to send, and a `skipped` row with a real payload was still never
// dispatched. Nothing here is a human ticking a box to say "trust me".
//
// AND IT RE-SENDS THE RECORDED PAYLOAD, which is why no route logic is copied
// in here. 0277's own header: the payload is a SNAPSHOT of what the user's save
// produced, never recomposed at drain. A transfer's snapshot is the complete
// instruction — DocNo, DtlKeys, fromDoc, writeback, lineWriteback — so sending
// it again is a RETRY, in the plainest sense, and enqueueConvert's call-site
// arguments never have to be rebuilt. That is also the reason an empty payload
// is a second, independent refusal rather than a detail: with `{body:{}}` there
// is literally nothing to retry.
//
// WHAT THIS DOES NOT CLAIM. `failed` means the service ANSWERED; it does not
// prove the account book was left untouched. If a document landed and only the
// reply was lost, a re-send writes a second one — the identical residual risk
// the create path already carries and documents (see includeFailed below, and
// docs/autocount-sync-reasons.md §3). The message is the diagnosis: a refusal
// naming a shape AutoCount would not accept wrote nothing, an ambiguous
// transport failure might have. When it is ambiguous, look in the book first.
//
// TWO CALLERS, ONE LADDER. requeueSkipped is the workflow's batch sweep;
// requeueOutboxRow is the AutoCount Sync page's per-row button. Both go through
// requeueOneRow, which is the single implementation of "may this document be
// sent again". The button adds three answers a by-id call can produce and a
// backlog sweep cannot — already-sent, row-pending, row-not-found — and the
// first of those is the only guard between a button press and a duplicate
// document in a live licensed account book.
// ----------------------------------------------------------------------------
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../env';
import type { AcDocType, AcOp } from '../../services/autocount-writeback';
import {
  dispatchOne, enqueueAcOp, enqueueConvert, enqueueEdit, enqueuePoCreate, enqueueSoCreate,
  MAX_ATTEMPTS,
  type AcDocRef, type AcOutboxPayload, type AcOutboxRow,
} from './autocount-outbox';
import { rebuildAllowed } from '../../services/ac-line-gone';
import { claimOutboxRow } from './autocount-claim';
import { reresolveConvertSource } from './convert-parent';
import { AC_TRANSFER_OPS, REQUEUE_NOTE_PREFIX } from './autocount-outbox-status';
import { isWritebackEnabled } from './autocount-writeback-flag';

type Sb = SupabaseClient<any, any, any>;

export const REQUEUE_DOC_TYPES = ['SO', 'PO', 'DO', 'GR', 'IV', 'PI'] as const;
export type RequeueDocType = (typeof REQUEUE_DOC_TYPES)[number];

export { REQUEUE_NOTE_PREFIX };

export type RequeueOutcome =
  | 'would-requeue'
  | 'requeued'
  | 'requeued-as-recorded'
  | 'requeued-with-parent'
  | 'still-refused'
  | 'not-recoverable'
  | 'already-in-autocount'
  | 'already-queued'
  | 'already-requeued'
  | 'document-gone'
  | 'switch-off'
  | 'declined'
  | 'already-sent'
  | 'row-pending'
  | 'sent-now'
  | 'send-now-refused'
  | 'send-now-retrying'
  | 'send-now-waiting'
  | 'not-waiting'
  | 'already-in-flight'
  | 'attempts-spent'
  | 'row-not-found'
  | 'read-failed';

export const REQUEUE_PUTS_IT_ON_ITS_WAY: ReadonlySet<RequeueOutcome> = new Set<RequeueOutcome>([
  'would-requeue',
  'requeued',
  'requeued-as-recorded',
  'requeued-with-parent',
]);

export const AC_REQUEUE_MEANING: Record<RequeueOutcome, string> = {
  requeued:
    'Sent back to the queue. It goes to AutoCount on the next five-minute sweep.',
  'requeued-as-recorded':
    'Sent back to the queue exactly as it was first recorded. This one is built by transferring the '
    + 'lines of the document above it, so there is nothing to rebuild — and anything changed on it '
    + 'since is not included. It goes on the next five-minute sweep.',
  'would-requeue':
    'This document is ready to go. Nothing was written, because this was a rehearsal.',
  'still-refused':
    'The ERP still will not send it. The reason shown is the one blocking it NOW, which may not be the one you just fixed.',
  'not-recoverable':
    'This one cannot be sent again from here. The reason shown says what to do instead.',
  'already-in-autocount':
    'This document is already in AutoCount. Sending it again would put a second copy in the account book.',
  'requeued-with-parent':
    'This one was recorded as having no earlier document, and that was wrong \u2014 its lines do come from one. It has been sent across as a proper conversion, and the earlier document went first if it was not already in the book.',
  'already-queued':
    'There is already a live attempt for this document. Nothing to add.',
  'already-requeued':
    'This was already sent back to the queue once. It is a record of what happened, not something still waiting.',
  'already-sent':
    'AutoCount already accepted this one. Sending it again would put a SECOND copy of the document in the account book, and an accepted document cannot simply be deleted there.',
  'row-pending':
    'This is already waiting in the queue. The next five-minute sweep will send it.',
  'sent-now':
    'Sent, and AutoCount took it. It is in the account book now — you did not have to wait for the five-minute sweep.',
  'send-now-refused':
    'It went to AutoCount just now and AutoCount would not take it. What the account book said is shown below.',
  'send-now-retrying':
    'It went out just now and did not get through. Nothing reached the account book, the document is still queued, and the five-minute sweep will keep trying. What came back is shown below.',
  'send-now-waiting':
    'Nothing was sent: this document is built from an earlier one that is not in AutoCount yet. It goes across on its own once that one has.',
  'not-waiting':
    'This one is not waiting to go out, so there is nothing to push. Only a document still queued can be sent early.',
  'already-in-flight':
    'It is going out right now — either the five-minute sweep picked it up, or somebody else pressed this a moment ago. Nothing was sent twice.',
  'attempts-spent':
    'This one has used all its tries and no sweep will pick it up again. Fix what AutoCount objected to, then use Send again rather than this.',
  'row-not-found':
    'That line is not in this company\'s queue. Refresh the page and try again.',
  'document-gone':
    'The document behind this line no longer exists in the ERP, so there is nothing to send.',
  'switch-off':
    'Sending to AutoCount is switched OFF, so nothing can be queued. Turn it on first, then try again.',
  declined:
    'The ERP did not send it and did not say why. Try once more; if it happens again someone needs to look.',
  'read-failed':
    'The queue could not be read just now, so nothing was tried. Try again in a moment.',
};

export const AC_REQUEUE_ACCEPTED: readonly RequeueOutcome[] = [
  'requeued', 'requeued-as-recorded', 'requeued-with-parent',
  'sent-now',
];

export function acRequeueAccepted(outcome: RequeueOutcome): boolean {
  return AC_REQUEUE_ACCEPTED.includes(outcome);
}

export interface RequeueResult {
  rowId: string;
  companyId: number;
  op: string;
  docType: string;
  docNo: string;
  docId: string | null;
  outcome: RequeueOutcome;
  detail: string;
  originalReason: string;
  newRowId: string | null;
}

export interface RequeueOptions {
  docNo?: string | null;
  docType?: RequeueDocType | 'ALL' | null;
  apply?: boolean;
  limit?: number;
  /**
   * ALSO re-send documents that FAILED, not only ones the ERP refused.
   *
   * Off by design, and the default must stay off. A `skipped` row never left
   * the ERP, so re-composing it is free. A `failed` row WAS sent and AutoCount
   * refused it — and "refused" is not the same as "changed nothing". The C#
   * create has no guard against a duplicate ERP document number, so if a
   * document landed and only the reply was lost, re-sending writes a SECOND one
   * into a licensed account book, where a sales order cannot simply be deleted.
   *
   * Turn it on only when the failure is known to have changed nothing on the
   * AutoCount side. A foreign key is the clear case: it rejects before the
   * insert, so nothing was written — that is what `FK_SO_SalesAgent` did to
   * HC-SO-2608-001 and -002 on 2026-08-13, six attempts each, and the whole
   * reason this option exists. An ambiguous 500 carrying AutoCount's own words
   * is NOT that case; look in the book first.
   */
  includeFailed?: boolean;
}

interface SkippedRow {
  id: string;
  company_id: number;
  status?: string;
  op: string;
  doc_type: string;
  doc_no: string;
  doc_id: string | null;
  last_error: string | null;
  dedupe_key?: string | null;
}

interface CapturedWrite {
  table: string;
  kind: 'insert' | 'update' | 'upsert' | 'delete';
  values: Record<string, unknown> | null;
}

/**
 * The SAME client for reads, and a recorder for writes.
 *
 * This is what makes the dry run trustworthy rather than a second opinion. The
 * alternative — predicting the composer's verdict here — would be a copy of the
 * composer's rules, and a copy that said "this will go through" while the real
 * one refused is worse than no dry run at all. So the dry run executes the REAL
 * enqueue, against the REAL document, and simply does not let it write: an
 * insert of a `pending` row means it would have queued, an insert of a `skipped`
 * row means noteReadFailure refused it and the row carries the current reason.
 *
 * APPLY then runs the same enqueue again, for real, only for the documents the
 * probe accepted. Two consequences worth stating:
 *
 *   • APPLY never lands a duplicate `skipped` row for a document that is still
 *     refused — the probe already knows, and the refusal is reported instead of
 *     being appended to the backlog a second time.
 *   • The document is read twice and could change in between. The real enqueue
 *     re-reads and re-refuses safely if it does, so the worst case is a report
 *     that is one refresh stale, not a wrong write.
 */
export function captureWrites(sb: Sb): { sb: Sb; writes: CapturedWrite[] } {
  const writes: CapturedWrite[] = [];
  const swallow = (): any => {
    const b: any = {
      eq: () => b, neq: () => b, in: () => b, is: () => b, match: () => b,
      select: () => b, order: () => b, limit: () => b,
      single: async () => ({ data: null, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null, count: null }).then(resolve, reject),
    };
    return b;
  };
  const record = (table: string, kind: CapturedWrite['kind']) => (values?: unknown) => {
    writes.push({ table, kind, values: (values ?? null) as Record<string, unknown> | null });
    return swallow();
  };
  const from = (table: string) => {
    const real = (sb as unknown as { from: (t: string) => Record<string, unknown> }).from(table);
    return new Proxy(real, {
      get(target, prop) {
        if (prop === 'insert' || prop === 'upsert' || prop === 'update') {
          return record(table, prop as CapturedWrite['kind']);
        }
        if (prop === 'delete') return record(table, 'delete');
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  };
  return { sb: { from } as unknown as Sb, writes };
}

function outboxInsert(writes: CapturedWrite[]): Record<string, unknown> | null {
  const w = writes.find((x) => x.table === 'autocount_outbox' && x.kind === 'insert');
  return w?.values ?? null;
}

function reasonFor(op: string): string {
  if (op === 'cancel') {
    return 'a cancel refusal is not re-queued here: either the document was withdrawn before it ever '
      + 'reached AutoCount, in which case there is nothing to cancel there, or the ERP is holding the '
      + 'wrong AutoCount number for it and re-sending would name the wrong document in a live book.';
  }
  /* THE THREE SHAPES, unchanged and still refused. What is new is only that this
     sentence is now reached for a SKIPPED transfer and not for a failed one:
     each of these is a property of the DOCUMENT, and none of them stops being
     true because the shop-floor service was replaced. */
  return 'a conversion refusal is not re-queued here: a parentless DO / GR / IV / PI can never exist '
    + 'in AutoCount at all, a merged conversion has no AutoCount shape, and a DtlKey-subset refusal '
    + 'is fixed by the line-key backfill and then re-raising the document.';
}

async function readCreateTarget(
  sb: Sb,
  row: SkippedRow,
): Promise<{ ok: true; linked: string | null; poId?: string } | { ok: false }> {
  if (row.op === 'create_so') {
    const { data, error } = await sb.from('mfg_sales_orders')
      .select('doc_no, linked_ac_docno').eq('doc_no', row.doc_no).maybeSingle();
    if (error || !data) return { ok: false };
    return { ok: true, linked: (data as { linked_ac_docno: string | null }).linked_ac_docno ?? null };
  }
  const q = row.doc_id
    ? sb.from('purchase_orders').select('id, linked_ac_docno').eq('id', row.doc_id)
    : sb.from('purchase_orders').select('id, linked_ac_docno').eq('po_number', row.doc_no);
  const { data, error } = await q.maybeSingle();
  if (error || !data) return { ok: false };
  const po = data as { id: string; linked_ac_docno: string | null };
  return { ok: true, linked: po.linked_ac_docno ?? null, poId: String(po.id) };
}

/**
 * A row for this document and this OPERATION that is NOT the one we are
 * re-sending, and is not another dead one. Only `pending` and `sent` can make a
 * re-send wrong: pending means the drain is already going to do it, sent means
 * it is in the book. Another `failed` row is just more history.
 *
 * Named for the operation rather than for the create since 2026-08-16: a
 * transfer re-send climbs the same rung, and `op` is already in the predicate.
 */
async function liveRowOtherThan(
  sb: Sb,
  row: SkippedRow,
): Promise<{ status: string } | null> {
  const { data, error } = await sb.from('autocount_outbox')
    .select('id, status')
    .eq('company_id', row.company_id)
    .eq('op', row.op)
    .eq('doc_no', row.doc_no)
    .in('status', ['pending', 'sent'])
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { status: String((data as { status?: unknown }).status ?? '') };
}

/**
 * Is a row for THIS DOCUMENT already waiting to be sent?
 *
 * The create path has asked this since it was written (`existingCreateRow`),
 * and the edit path never did. That asymmetry is what
 * `docs/bugs/0771-a-sweep-queued-twenty-one-rebuilds-of-one-document.md` is
 * about: `HC-SO-012312` carries 21 refused edits, one per save, and a sweep
 * climbed the ladder 21 times and would have queued 21 REBUILDS of one order —
 * twenty-one InternalSaves against a live licensed book, each destroying and
 * reissuing every DtlKey on it.
 *
 * A rebuild does not accumulate: it lays down the ERP's lines AS THEY ARE NOW,
 * so the first one already carries every later save's content, and the other
 * twenty are the same instruction sent again. That is why collapsing them is
 * not a shortcut — the second one has nothing left to say.
 *
 * PENDING ONLY, and never `sent`. A document that has been edited a hundred
 * times legitimately has a hundred `sent` edit rows behind it; vetoing on those
 * would refuse every document the write-back has ever succeeded on. The rung
 * this mirrors is `row-pending`, whose reasoning is already written above: a
 * pending row is going out on the next five-minute sweep, so "send it again"
 * gains nothing and can only duplicate work.
 *
 * ANY OP, not just this one. A create that is still queued means the document
 * is not in the book yet, and an edit rebuild of a document AutoCount has never
 * seen is not a thing to queue behind it.
 */
async function pendingRowForDocument(
  sb: Sb,
  row: SkippedRow,
): Promise<{ op: string } | null> {
  const { data, error } = await sb.from('autocount_outbox')
    .select('id, op')
    .eq('company_id', row.company_id)
    .eq('doc_type', row.doc_type)
    .eq('doc_no', row.doc_no)
    .eq('status', 'pending')
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { op: String((data as { op?: unknown }).op ?? '') };
}
async function existingCreateRow(
  sb: Sb,
  row: SkippedRow,
): Promise<{ status: string } | null> {
  const { data, error } = await sb.from('autocount_outbox')
    .select('id, status')
    .eq('company_id', row.company_id)
    .eq('op', row.op)
    .eq('doc_no', row.doc_no)
    .neq('status', 'skipped')
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as { status: string };
}

async function readRowPayload(sb: Sb, rowId: string): Promise<AcOutboxPayload | null> {
  const { data, error } = await sb.from('autocount_outbox')
    .select('payload').eq('id', rowId).maybeSingle();
  if (error || !data) return null;
  const p: unknown = (data as { payload?: unknown }).payload;
  if (!p || typeof p !== 'object') return null;
  const body: unknown = (p as { body?: unknown }).body;
  if (!body || typeof body !== 'object' || !Object.keys(body).length) return null;
  return p as AcOutboxPayload;
}

async function readTransferTarget(
  sb: Sb,
  ref: AcDocRef,
): Promise<{ ok: true; linked: string | null } | { ok: false }> {
  const { data, error } = await sb.from(ref.table)
    .select(`${ref.keyCol}, linked_ac_docno`).eq(ref.keyCol, ref.key).maybeSingle();
  if (error || !data) return { ok: false };
  return { ok: true, linked: (data as { linked_ac_docno?: string | null }).linked_ac_docno ?? null };
}

interface Verdict {
  outcome: RequeueOutcome;
  detail: string;
  newRowId?: string | null;
}

/**
 * MAY THIS EDIT BE SENT AGAIN - as a REBUILD, and only ever as one.
 *
 * THE REFUSAL THIS REPLACES WAS RIGHT ABOUT ITS FACTS AND WRONG IN ITS
 * CONCLUSION. A skipped edit's payload is `{}`, so the `retire` entries the
 * original save carried - the lines it hard-DELETED - cannot be recovered from
 * the row, and a re-composed KEYED edit would leave those lines live and
 * transferable in the account book. Every word of that is still true.
 *
 * A REBUILD DOES NOT NEED THAT LIST. It clears the document's details and lays
 * the ERP's current lines down, so the two sides finish identical - which is
 * what the retire entries were approximating in the first place, and it is the
 * owner's rule in his own words: the AutoCount lines are to match the ERP's.
 * The one thing the old refusal protected against is the one thing a rebuild
 * cannot do.
 *
 * IT IS NEVER AUTOMATIC. `docs/bugs/0613` retracted the version that rebuilt any
 * unmatchable document on save: a rebuild destroys and reissues every DtlKey,
 * and an ordinary edit must not pay that to avoid backfilling one key. This runs
 * only when an operator re-sends a document that is ALREADY held back - a
 * deliberate act on a document that is otherwise going nowhere.
 *
 * TWO REFUSALS SURVIVE AND NEITHER IS RE-IMPLEMENTED HERE. `rebuildAllowed`
 * refuses a document built by conversion and one whose keys a purchase order
 * holds (`docs/bugs/0611`, `docs/bugs/0609`); the HOST refuses a document its
 * own tables say was transferred. This function asks the question - those two
 * answer it, and a refusal comes back as `still-refused` carrying their words.
 */
async function editRebuildVerdict(
  sb: Sb,
  raw: SkippedRow,
  companyId: number,
  apply: boolean,
): Promise<Verdict> {
  const docType = String(raw.doc_type).toUpperCase();
  if (!rebuildAllowed({}, docType)) {
    return {
      outcome: 'not-recoverable',
      detail: `a ${docType} is built by conversion, and its lines are where AutoCount records what it `
        + 'was converted FROM. A rebuild clears exactly those lines, and the host cannot catch it - its '
        + 'guard reads TransferedQty, which is the ONWARD direction. Only a sales order or a purchase '
        + 'order may be re-sent this way (docs/bugs/0611).',
    };
  }

  /* ONE REBUILD PER DOCUMENT. Asked before the composer runs, because the cost
     this avoids is not the composing — it is the send. See
     pendingRowForDocument for why twenty of twenty-one rows have nothing left
     to say. */
  const queued = await pendingRowForDocument(sb, raw);
  if (queued) {
    return {
      outcome: 'already-queued',
      detail: `a ${queued.op} row for this document is already queued and the five-minute sweep will `
        + "send it. A rebuild lays down the ERP's lines as they stand now, so that row already carries "
        + 'everything this one would have said.',
    };
  }

  const editOpts = {
    companyId,
    docType: docType as AcDocType,
    ...(docType === 'SO' ? { docNo: raw.doc_no } : { docId: raw.doc_id ?? raw.doc_no }),
    rebuild: true,
  };
  const probe = captureWrites(sb);
  await enqueueEdit(probe.sb, editOpts);
  const attempted = outboxInsert(probe.writes);
  if (!attempted) {
    return {
      outcome: 'declined',
      detail: 'the enqueue composed nothing and wrote no note. The commonest cause is that the document '
        + 'carries no linked_ac_docno - it never reached AutoCount, so there is nothing there to rebuild.',
    };
  }
  if ((attempted.status ?? 'pending') === 'skipped') {
    return { outcome: 'still-refused', detail: String(attempted.last_error ?? 'refused, no reason recorded') };
  }
  if (!apply) {
    return {
      outcome: 'would-requeue',
      detail: 'the composer accepts it as a REBUILD. APPLY would queue an edit that REPLACES this '
        + "document's lines in the account book with the ERP's. Every AutoCount line key on it is "
        + 'reissued, which is safe here and is why nothing does this on an ordinary save.',
    };
  }
  if (!(await enqueueEdit(sb, editOpts))) {
    return {
      outcome: 'declined',
      detail: 'the probe accepted this document and the real enqueue declined it. Either another run '
        + 'queued it first, or the document changed in between and the composer refused it - re-run '
        + 'this to see which.',
    };
  }
  const newRowId = await findQueuedRowId(sb, raw);
  await annotate(sb, raw, newRowId);
  return {
    outcome: 'requeued',
    detail: `queued as a REBUILD${newRowId ? ` (outbox ${newRowId})` : ''}. The 5-minute cron sends it, `
      + "and the account book finishes holding exactly the ERP's lines, in the ERP's order.",
    newRowId,
  };
}

/**
 * MAY THIS TRANSFER BE SENT AGAIN — the rungs a conversion takes, and the ones
 * it does not share with a create.
 *
 * The whole argument is in this module's header. In one line: a transfer is
 * re-sendable exactly when the QUEUE DISPATCHED IT AND THE SERVICE REFUSED, and
 * the two recorded facts that say so — `status = 'failed'` and a composed
 * payload — must BOTH hold. Neither is a human asserting anything; both are
 * written by the code paths named below and by nothing else.
 *
 * There is no probe here and no dry-run recorder, because there is nothing to
 * compose: the payload is the instruction. `captureWrites` exists to make the
 * create path's dry run execute the real composer rather than predict it, and a
 * predicate that reads three columns has nothing to predict.
 */
const RESOLVED_TARGET: Record<string, { table: 'grns' | 'purchase_invoices' }> = {
  po_to_gr: { table: 'grns' },
  gr_to_pi: { table: 'purchase_invoices' },
};

/**
 * A row recorded as parentless whose document turns out to HAVE a parent:
 * compose the conversion the create should have composed and queue it.
 *
 * Returns null when the claim was true after all — the caller then gives the
 * refusal it always gave, which is the right answer for a document genuinely
 * keyed in by hand. Every guard the failed-row path applies is applied here
 * too, in the same order and for the same reasons: a document already in the
 * book must not be transferred twice, and a live row for the same operation
 * must not be doubled.
 */
async function parentedAfterAll(
  sb: Sb,
  raw: SkippedRow,
  apply: boolean,
): Promise<Verdict | null> {
  const spec = RESOLVED_TARGET[raw.op];
  if (!spec) return null;

  const src = await reresolveConvertSource(sb, raw.op, raw.doc_id);
  if (!src) return null;

  /* THE DUPLICATE GUARD, on the same column the drain writes on success — read
     straight from the target table, because a parentless row stores no
     writeback descriptor for readTransferTarget to follow. */
  const { data: tgt, error } = await sb.from(spec.table)
    .select('id, linked_ac_docno').eq('id', String(raw.doc_id)).maybeSingle();
  if (error || !tgt) {
    return { outcome: 'document-gone', detail: 'the ERP document this row is about could not be read. Nothing to re-queue.' };
  }
  const linked = (tgt as { linked_ac_docno: string | null }).linked_ac_docno ?? null;
  if (linked) {
    return {
      outcome: 'already-in-autocount',
      detail: `it already carries linked_ac_docno ${linked}. Transferring it again would `
        + 'duplicate the document in the live account book.',
    };
  }

  const live = await liveRowOtherThan(sb, raw);
  if (live) {
    return {
      outcome: 'already-queued',
      detail: `a ${live.status} ${raw.op} row for this document already exists. Nothing to add.`,
    };
  }

  if (!apply) {
    return {
      outcome: 'would-requeue',
      detail: `APPLY would compose a real ${raw.op} from ${src.ids.length} source `
        + `${src.table} row(s) and queue it. The row's "no earlier document" is wrong.`,
    };
  }

  const queued = await enqueueConvert(sb, {
    companyId: Number(raw.company_id),
    op: raw.op as 'po_to_gr' | 'gr_to_pi',
    docType: raw.doc_type as 'GR' | 'PI',
    docNo: raw.doc_no,
    docId: raw.doc_id,
    from: src.ids.map((id) => ({ table: src.table, keyCol: 'id' as const, key: id })),
    to: { table: spec.table, keyCol: 'id', key: String(raw.doc_id) },
  });
  if (!queued) {
    return {
      outcome: 'declined',
      detail: 'the conversion composed but the queue refused the row. Either another run queued this '
        + 'document first, or the write-back switch went off in between.',
    };
  }
  const newRowId = await findQueuedRowId(sb, raw);
  await annotate(sb, raw, newRowId);
  return {
    outcome: 'requeued-with-parent',
    detail: `composed a real ${raw.op} from ${src.ids.length} source ${src.table} row(s) and queued it`
      + `${newRowId ? ` (outbox ${newRowId})` : ''}. The recorded "no earlier document" was wrong.`,
    newRowId,
  };
}

async function transferVerdict(
  sb: Sb,
  raw: SkippedRow,
  status: string,
  apply: boolean,
): Promise<Verdict> {
  if (status !== 'failed') {
    /* THE ROW SAID PARENTLESS. ASK THE DOCUMENT. Owner 2026-08-24: 「我的 GR PO
       所有文件都要有 Send Now 的 button」. Eight production receipts and supplier
       invoices carry "there is no earlier document to carry across" and their
       lines name a purchase order anyway — the create path did not look
       (docs/bugs/0524). Replaying that answer is replaying a false statement, so
       the parent is resolved afresh from the child's own lines. Only when the
       document really has none does the old refusal stand. */
    const revived = await parentedAfterAll(sb, raw, apply);
    if (revived) return revived;
    return { outcome: 'not-recoverable', detail: reasonFor(raw.op) };
  }

  const payload = await readRowPayload(sb, String(raw.id));
  if (!payload) {
    return {
      outcome: 'not-recoverable',
      detail: 'this row records no composed document. A transfer is re-sent by queueing the '
        + 'instruction the ERP already built, and there is nothing stored here to send.',
    };
  }
  if (!payload.writeback) {
    return {
      outcome: 'not-recoverable',
      detail: 'this row names no ERP document to write the AutoCount number back onto, so a re-send '
        + 'could not be checked against the account book and could not be recorded if it landed.',
    };
  }

  const target = await readTransferTarget(sb, payload.writeback);
  if (!target.ok) {
    return {
      outcome: 'document-gone',
      detail: 'the ERP document this row is about could not be read. Nothing to re-queue.',
    };
  }
  if (target.linked) {
    return {
      outcome: 'already-in-autocount',
      detail: `it already carries linked_ac_docno ${target.linked}. Transferring it again would `
        + 'duplicate the document in the live account book.',
    };
  }

  const live = await liveRowOtherThan(sb, raw);
  if (live) {
    return {
      outcome: 'already-queued',
      detail: `a ${live.status} ${raw.op} row for this document already exists. Nothing to add.`,
    };
  }

  if (!apply) {
    return {
      outcome: 'would-requeue',
      detail: `APPLY would queue the recorded ${raw.op} instruction again, unchanged.`,
    };
  }

  const queued = await enqueueAcOp(sb, {
    companyId: Number(raw.company_id),
    op: raw.op as AcOp,
    docType: raw.doc_type as AcDocType,
    docNo: raw.doc_no,
    docId: raw.doc_id,
    payload,
    dedupeKey: raw.dedupe_key ?? null,
  });
  if (!queued) {
    return {
      outcome: 'declined',
      detail: 'the queue refused the new row. Either another run queued this document first (the '
        + 'pending-dedupe index refuses the second) or the write-back switch went off in between — '
        + 're-run this to see which.',
    };
  }
  const newRowId = await findQueuedRowId(sb, raw);
  await annotate(sb, raw, newRowId);
  return {
    outcome: 'requeued-as-recorded',
    detail: `queued the recorded ${raw.op} instruction again${newRowId ? ` (outbox ${newRowId})` : ''}. `
      + 'The 5-minute cron sends it.',
    newRowId,
  };
}

export async function requeueOneRow(
  sb: Sb,
  raw: SkippedRow,
  opts: { apply: boolean; resendingThisRow: boolean },
): Promise<RequeueResult> {
  const companyId = Number(raw.company_id);
  const base = {
    rowId: String(raw.id),
    companyId,
    op: String(raw.op),
    docType: String(raw.doc_type),
    docNo: String(raw.doc_no),
    docId: raw.doc_id == null ? null : String(raw.doc_id),
    originalReason: raw.last_error ?? '',
    newRowId: null as string | null,
  };
  const say = (outcome: RequeueOutcome, detail: string): RequeueResult => ({ ...base, outcome, detail });

  const status = String(raw.status ?? '');
  const isTransfer = (AC_TRANSFER_OPS as readonly string[]).includes(raw.op);

  /* RULE ONE, AND THE ONLY ONE WITH NO EXCEPTION, held by the LADDER and not
     only by its callers. requeueOutboxRow already refuses a `sent` row before
     it gets here and requeueSkipped cannot select one — so this rung is
     unreachable from both of today's entry points, and that is exactly why it
     belongs here. This function is the single answer to "may this document be
     sent again"; a third caller that forgot the check, or a `sent` row reaching
     the batch sweep through a widened select, would otherwise put a SECOND copy
     of a document into a live licensed account book. The two guards cost one
     string comparison between them. */
  if (status === 'sent') {
    return say('already-sent', 'AutoCount accepted this document and recorded it in the account book. '
      + 'Sending it again would create a SECOND copy: the AutoCount create has no duplicate guard on '
      + 'the ERP document number, and an accepted document cannot simply be deleted there.');
  }

  if (raw.op !== 'create_so' && raw.op !== 'create_po' && raw.op !== 'edit' && !isTransfer) {
    return say('not-recoverable', reasonFor(raw.op));
  }
  if ((raw.last_error ?? '').startsWith(REQUEUE_NOTE_PREFIX)) {
    return say('already-requeued', 'an earlier run of this tool already re-queued this skip; the row is '
      + 'history now, not backlog.');
  }
  if (!(await isWritebackEnabled(sb, companyId))) {
    return say('switch-off', `scm.autocount_writeback is off for company ${companyId}, so an enqueue `
      + 'would return early and write nothing. Turn it on (AutoCount write-back (on/off) workflow) '
      + 'and run this again.');
  }

  if (isTransfer) {
    const v = await transferVerdict(sb, raw, status, opts.apply);
    return { ...base, outcome: v.outcome, detail: v.detail, newRowId: v.newRowId ?? null };
  }

  if (raw.op === 'edit') {
    const v = await editRebuildVerdict(sb, raw, companyId, opts.apply);
    return { ...base, outcome: v.outcome, detail: v.detail, newRowId: v.newRowId ?? null };
  }

  const target = await readCreateTarget(sb, raw);
  if (!target.ok) {
    return say('document-gone', 'the ERP document this row is about could not be read. Nothing to re-queue.');
  }
  if (target.linked) {
    return say('already-in-autocount', `it already carries linked_ac_docno ${target.linked}. Creating it `
      + 'again would duplicate the document in the live account book.');
  }
  const existing = opts.resendingThisRow
    ? await liveRowOtherThan(sb, raw)
    : await existingCreateRow(sb, raw);
  if (existing) {
    return say('already-queued', `a ${existing.status} ${raw.op} row for this document already exists. `
      + (existing.status === 'failed'
        ? 'A failed create was sent and refused by AutoCount — a different problem from a refusal '
          + 'that never left the ERP, and not this tool\'s call to re-send.'
        : 'Nothing to add.'));
  }

  const probe = captureWrites(sb);
  const enqueue = (client: Sb) => (raw.op === 'create_so'
    ? enqueueSoCreate(client, { companyId, docNo: raw.doc_no })
    : enqueuePoCreate(client, { companyId, poId: target.poId ?? String(raw.doc_id ?? '') }));
  await enqueue(probe.sb);
  const attempted = outboxInsert(probe.writes);
  if (!attempted) {
    return say('declined', 'the enqueue returned without composing anything and without writing a note. '
      + 'Nothing was queued and nothing is wrong with the document that this can name.');
  }
  if ((attempted.status ?? 'pending') === 'skipped') {
    return say('still-refused', String(attempted.last_error ?? 'refused, no reason recorded'));
  }
  if (!opts.apply) {
    return say('would-requeue', 'the composer accepts it now. APPLY would queue a '
      + `${raw.op} row and annotate this skip.`);
  }

  const { queued } = await enqueue(sb);
  if (!queued) {
    return say('declined', 'the probe accepted this document and the real enqueue declined it. Either '
      + 'another run queued it first (the pending-dedupe index refuses the second), or the document '
      + 'changed in between and the composer refused it — re-run this to see which.');
  }
  const newRowId = await findQueuedRowId(sb, raw);
  await annotate(sb, raw, newRowId);
  return {
    ...say('requeued', `queued as a fresh ${raw.op}${newRowId ? ` (outbox ${newRowId})` : ''}. `
      + 'The 5-minute cron sends it.'),
    newRowId,
  };
}

export async function requeueSkipped(sb: Sb, opts: RequeueOptions = {}): Promise<RequeueResult[]> {
  const apply = opts.apply === true;
  const includeFailed = opts.includeFailed === true;
  let q = sb.from('autocount_outbox')
    .select(REQUEUE_ROW_COLS)
    .in('status', includeFailed ? ['skipped', 'failed'] : ['skipped'])
    .order('created_at', { ascending: true })
    .limit(opts.limit ?? 200);
  if (opts.docNo) q = q.eq('doc_no', opts.docNo);
  else if (opts.docType && opts.docType !== 'ALL') q = q.eq('doc_type', opts.docType);
  const { data, error } = await q;
  if (error) throw new Error(`could not read the outbox: ${error.code ?? ''} ${error.message ?? ''}`.trim());

  const onTheirWay = new Set<string>();
  const docKey = (r: SkippedRow) => `${String(r.doc_type)}:${String(r.doc_no)}`;

  const results: RequeueResult[] = [];
  for (const raw of (data ?? []) as SkippedRow[]) {
    if (onTheirWay.has(docKey(raw))) {
      results.push({
        rowId: String(raw.id),
        companyId: Number(raw.company_id),
        op: String(raw.op),
        docType: String(raw.doc_type),
        docNo: String(raw.doc_no),
        docId: raw.doc_id == null ? null : String(raw.doc_id),
        outcome: 'already-queued',
        detail: 'an earlier row in this same run already put this document back on its way. Re-sending '
          + 'it again would repeat one instruction, not carry a second one.',
        originalReason: raw.last_error ?? '',
        newRowId: null,
      });
      continue;
    }
    const result = await requeueOneRow(sb, raw, {
      apply,
      resendingThisRow: includeFailed && raw.status === 'failed',
    });
    if (REQUEUE_PUTS_IT_ON_ITS_WAY.has(result.outcome)) onTheirWay.add(docKey(raw));
    results.push(result);
  }
  return results;
}

const REQUEUE_ROW_COLS =
  'id, company_id, op, doc_type, doc_no, doc_id, status, last_error, dedupe_key';

export interface RequeueRowOptions {
  rowId: string;
  /**
   * The caller's ACTIVE company, and the entire tenant boundary.
   *
   * REQUIRED, with no default and no `?? `. The SCM supabase client is the
   * SERVICE ROLE and bypasses RLS, so the `.eq('company_id', …)` below is the
   * only thing standing between a row id and another company's account book —
   * and a re-queue there is a document pushed into books the caller cannot even
   * see. An optional company would mean "every company" for any caller that
   * forgot it, which is the shape this repo has pooled two companies' data over
   * twice (CLAUDE.md, scm/lib/companyScope.ts).
   */
  companyId: number;
}

export async function requeueOutboxRow(sb: Sb, opts: RequeueRowOptions): Promise<RequeueResult> {
  const missing = (outcome: RequeueOutcome, detail: string): RequeueResult => ({
    rowId: opts.rowId,
    companyId: opts.companyId,
    op: '',
    docType: '',
    docNo: '',
    docId: null,
    outcome,
    detail,
    originalReason: '',
    newRowId: null,
  });

  let raw: SkippedRow;
  try {
    const { data, error } = await sb.from('autocount_outbox')
      .select(REQUEUE_ROW_COLS)
      /* Both predicates, on the SAME statement. Reading by id and checking the
         company afterwards would be the scoped-read-then-open-write shape
         CLAUDE.md names, one step earlier. */
      .eq('id', opts.rowId)
      .eq('company_id', opts.companyId)
      .maybeSingle();
    if (error) {
      return missing('read-failed', `the outbox row could not be read: ${error.message}`);
    }
    if (!data) {
      return missing('row-not-found', 'no outbox row with that id in this company.');
    }
    raw = data as unknown as SkippedRow;
  } catch (e) {
    return missing('read-failed', e instanceof Error ? e.message : String(e));
  }

  const status = String(raw.status ?? '');
  const base = {
    rowId: String(raw.id),
    companyId: Number(raw.company_id),
    op: String(raw.op),
    docType: String(raw.doc_type),
    docNo: String(raw.doc_no),
    docId: raw.doc_id == null ? null : String(raw.doc_id),
    originalReason: raw.last_error ?? '',
    newRowId: null as string | null,
  };
  if (status === 'sent') {
    return {
      ...base,
      outcome: 'already-sent',
      detail: 'AutoCount accepted this document and recorded it in the account book. Sending it '
        + 'again would create a SECOND copy: the AutoCount create has no duplicate guard on the '
        + 'ERP document number, and an accepted document cannot simply be deleted there.',
    };
  }
  if (status === 'pending') {
    return {
      ...base,
      outcome: 'row-pending',
      detail: 'this row is already queued and the next 5-minute sweep will send it. Re-sending it '
        + 'could only add a second create for the same document.',
    };
  }
  return requeueOneRow(sb, raw, { apply: true, resendingThisRow: status === 'failed' });
}

export async function sendOutboxRowNow(
  env: Env,
  sb: Sb,
  opts: RequeueRowOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<RequeueResult> {
  const missing = (outcome: RequeueOutcome, detail: string): RequeueResult => ({
    rowId: opts.rowId,
    companyId: opts.companyId,
    op: '',
    docType: '',
    docNo: '',
    docId: null,
    outcome,
    detail,
    originalReason: '',
    newRowId: null,
  });

  let raw: AcOutboxRow & { last_error?: string | null };
  try {
    const { data, error } = await sb.from('autocount_outbox')
      .select('id, company_id, op, doc_type, doc_no, doc_id, payload, status, attempts, dedupe_key, last_error')
      .eq('id', opts.rowId)
      .eq('company_id', opts.companyId)
      .maybeSingle();
    if (error) return missing('read-failed', `the outbox row could not be read: ${error.message}`);
    if (!data) return missing('row-not-found', 'no outbox row with that id in this company.');
    raw = data as unknown as AcOutboxRow & { last_error?: string | null };
  } catch (e) {
    return missing('read-failed', e instanceof Error ? e.message : String(e));
  }

  const base = {
    rowId: String(raw.id),
    companyId: Number(raw.company_id),
    op: String(raw.op),
    docType: String(raw.doc_type),
    docNo: String(raw.doc_no),
    docId: raw.doc_id == null ? null : String(raw.doc_id),
    originalReason: raw.last_error ?? '',
    newRowId: null as string | null,
  };
  const status = String(raw.status ?? '');
  const attempts = Number(raw.attempts ?? 0);

  if (status !== 'pending') {
    return {
      ...base,
      outcome: 'not-waiting',
      detail: `this row is ${status}, and only a pending row is waiting to go out. `
        + 'Send again is the action for a refused or held-back document; it re-composes '
        + 'the document and starts a fresh set of attempts, which this deliberately does not.',
    };
  }

  if (attempts >= MAX_ATTEMPTS) {
    return {
      ...base,
      outcome: 'attempts-spent',
      detail: `this row has used all ${MAX_ATTEMPTS} attempts and is not selected by the sweep any more.`,
    };
  }

  if (!(await isWritebackEnabled(sb, base.companyId))) {
    return { ...base, outcome: 'switch-off', detail: 'scm.autocount_writeback is off for this company.' };
  }

  if (!(await claimOutboxRow(sb, base.rowId))) {
    return {
      ...base,
      outcome: 'already-in-flight',
      detail: 'the row is claimed by another dispatcher — the five-minute sweep, or another '
        + 'operator pressing this at the same moment. Nothing was sent from here, which is the '
        + 'point: two dispatches of one row are two documents in the account book.',
    };
  }

  let outcome: Awaited<ReturnType<typeof dispatchOne>>;
  try {
    outcome = await dispatchOne(env, sb, raw as AcOutboxRow, fetchImpl);
  } catch (e) {
    /* dispatchOne marks the row on every outcome it RETURNS, so the claim is
       released there; a throw skips that and the lease (AC_CLAIM_LEASE_MS) is
       what frees the row. Reported as a refusal rather than a 500 because
       something may well have reached the host, and "nothing happened" would be
       a claim this code cannot make. */
    return {
      ...base,
      outcome: 'send-now-retrying',
      detail: e instanceof Error ? e.message : String(e),
    };
  }

  let said = '';
  try {
    const { data, error } = await sb.from('autocount_outbox')
      .select('last_error').eq('id', base.rowId).eq('company_id', base.companyId).maybeSingle();
    /* BIND THE ERROR AND SAY SO. supabase-js does not throw, so an unbound
       `error` here would make a failed read indistinguishable from a row whose
       reason is genuinely blank — and this string IS the diagnosis the operator
       gets back. Silently empty would land him on a refusal that explains
       nothing, which is the failure class this repo names by name. */
    if (error) said = `the row was updated but its reason could not be read back: ${error.message}`;
    else said = String((data as { last_error?: string | null } | null)?.last_error ?? '');
  } catch (e) {
    said = `the row was updated but its reason could not be read back: ${e instanceof Error ? e.message : String(e)}`;
  }

  if (outcome === 'sent') return { ...base, outcome: 'sent-now', detail: '' };
  if (outcome === 'waiting') return { ...base, outcome: 'send-now-waiting', detail: said };
  if (outcome === 'failed') return { ...base, outcome: 'send-now-refused', detail: said };
  return { ...base, outcome: 'send-now-retrying', detail: said };
}

async function findQueuedRowId(sb: Sb, row: SkippedRow): Promise<string | null> {
  try {
    const { data, error } = await sb.from('autocount_outbox')
      .select('id')
      .eq('company_id', row.company_id)
      .eq('op', row.op)
      .eq('doc_no', row.doc_no)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return String((data as { id: string }).id);
  } catch {
    return null;
  }
}

/**
 * Settle the old skip so it stops reading as backlog.
 *
 * THE STATUS IS DELIBERATELY UNCHANGED. 0277's CHECK admits exactly four
 * statuses, and every one of them would be a lie here: this row was never sent
 * and never failed, and flipping it to `pending` would hand the drain a row
 * whose payload is `{}`. A fifth status would need a migration to describe a
 * state nothing reads. So the row stays `skipped` — which is still true, nothing
 * was ever sent for it — and the NOTE carries what changed.
 *
 * The note goes in front of `last_error` because that is the one field the
 * health report prints, so an operator sees the settlement in the same line as
 * the original reason. The original text is kept whole: the point of an
 * append-only table is that the refusal that happened is still readable a year
 * later, next to the date somebody re-asked the question.
 */
async function annotate(sb: Sb, row: SkippedRow, newRowId: string | null): Promise<void> {
  const at = new Date().toISOString();
  const note = `${REQUEUE_NOTE_PREFIX} ${at}${newRowId ? ` -> outbox ${newRowId}` : ''}] `;
  await sb.from('autocount_outbox')
    .update({ last_error: `${note}${row.last_error ?? ''}`, updated_at: at })
    .eq('id', row.id);
}
