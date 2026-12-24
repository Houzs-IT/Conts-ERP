export const AC_OUTBOX_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type AcOutboxStatus = (typeof AC_OUTBOX_STATUSES)[number];

export const AC_OUTBOX_STATES = ['pending', 'sent', 'failed', 'skipped', 'requeued'] as const;
export type AcOutboxState = (typeof AC_OUTBOX_STATES)[number];

export const REQUEUE_NOTE_PREFIX = '[re-queued';

export const AC_MAX_ATTEMPTS = 6;

export const AC_STATE_MEANING: Record<AcOutboxState, string> = {
  pending:
    'Queued. The 5-minute cron will send it. Not an error by itself — only if the age keeps climbing.',
  sent: 'In the AutoCount account book, under the document number shown.',
  failed:
    'AutoCount refused it, or it ran out of attempts. The document is in the ERP and NOT in the account book.',
  skipped:
    'The ERP decided not to send it, on purpose. The reason names the remedy.',
  requeued:
    'A refusal that has already been asked again. Its document is queued or sent under a newer row — this is the record, not an open item.',
};

export interface AcSkipKind {
  kind: string;
  needle: string;
  remedy: string;
}

export const AC_SKIP_KINDS: readonly AcSkipKind[] = [
  {
    kind: 'keyless-line',
    needle: 'refused, nothing sent (KeylessLineError)',
    remedy: 'line identity missing — backfill linked_ac_dtlkey, then save again',
  },
  {
    kind: 'sofa-collapse',
    needle: 'refused, nothing sent (SofaCollapseError)',
    remedy:
      "sofa build cannot be folded into AutoCount's one line without inventing Desc2 text",
  },
  {
    kind: 'item-code',
    needle: 'refused, nothing sent (ItemCodeError)',
    remedy:
      'an ERP item resolves to no single AutoCount ItemCode — fix the cutover map (scm.autocount_item_bindings)',
  },
  {
    kind: 'desc2-too-long',
    needle: 'refused, nothing sent (Desc2TooLongError)',
    remedy:
      "a line's Further Description is over AutoCount's nvarchar(100) — shorten the special order or "
      + 'the colour text on that line, then save again',
  },
  {
    kind: 'missing-location',
    needle: 'refused, nothing sent (MissingLocationError)',
    remedy:
      'a line carries no stock location — set the warehouse on the line, or the sales location on the document',
  },
  {
    kind: 'missing-agent',
    needle: 'refused, nothing sent (MissingAgentError)',
    remedy:
      'the sales order names no salesperson AutoCount knows — assign a salesperson on the order, then send it again',
  },
  {
    kind: 'missing-sales-location',
    needle: 'refused, nothing sent (MissingSalesLocationError)',
    remedy:
      'the sales order itself carries no stock location and has no live line to take one from — set the sales location, or add a line with a warehouse',
  },
  {
    kind: 'missing-creditor',
    needle: 'refused, nothing sent (MissingCreditorError)',
    remedy:
      "the purchase order's supplier has no AutoCount creditor code — fill in scm.suppliers.code for that supplier, then send it again",
  },
  {
    kind: 'compose-failed',
    needle: 'compose failed, nothing sent',
    remedy:
      'the ERP could not read its own document while composing — a read fault, not a refusal',
  },
  {
    kind: 'host-unreachable',
    needle: 'the AutoCount host did not answer',
    remedy: 'the request never reached the machine — the sync service on that host is not answering',
  },
  {
    kind: 'masters-not-opened',
    needle: 'masters not opened',
    remedy: 'an item or salesperson could not be opened in AutoCount',
  },
  {
    kind: 'no-source-document',
    needle: 'no source document to transfer from',
    remedy: 'raised with no parent — cannot exist in AutoCount at all',
  },
  {
    kind: 'no-autocount-shape',
    needle: 'AutoCount transfers from ONE source document',
    remedy:
      'recorded before merged conversions could be sent (2026-08-18) — nothing was composed, so Send again has nothing to send; raise it in AutoCount by hand. Documents raised since then sync merged',
  },
  {
    /* ADDED 2026-08-17 with the fix to POST /sales-invoices. The ERP lets an
       invoice carry a standalone line beside its delivered ones; AutoCount
       builds the invoice by transferring the delivery order's lines, so the
       standalone half would simply not be there — an invoice in the book worth
       less than the one the customer holds. Its own class because its remedy is
       its own: split the document, which is nothing like backfilling a key. */
    kind: 'mixed-source-lines',
    needle: 'came from no source document',
    remedy:
      'part of this document was not delivered on the source — raise the delivered lines from the Delivery Order and the rest as a separate invoice',
  },
  {
    kind: 'dtlkey-subset',
    needle: 'carry no AutoCount DtlKey',
    remedy:
      'a PART of the parent was transferred and the ERP cannot name which lines — backfill linked_ac_dtlkey on the SOURCE document, then raise this document again',
  },
  {
    kind: 'cancelled-before-send',
    needle: 'cancelled in the ERP before it was written to AutoCount',
    remedy:
      'nothing to do — the document was cancelled while its create was still queued, so neither ever reached the account book',
  },
  {
    kind: 'edit-before-counterpart',
    needle: 'edited before its AutoCount counterpart existed',
    remedy:
      'the conversion that creates this document is still queued and will transfer the source lines, not this edit — save the document again once it has drained',
  },
  {
    kind: 'grn-mislinked',
    needle: 'not of this goods receipt',
    remedy:
      "the goods receipt's AutoCount number is its purchase order's, a cutover convention — the real receipt numbers are on the PO (linked_ac_grn_docnos), and nothing can be sent for this GRN until one is chosen",
  },
] as const;

export const AC_SKIP_UNRECOGNISED = 'unrecognised';

export function acParentlessCreateReason(missing: string): string {
  return `created with ${missing}, so there is no source document to transfer from. `
    + 'AutoCount builds a delivery order, a goods received or an invoice only by carrying '
    + 'an earlier document into it, so this document cannot be created in the account book '
    + 'at all and will stay ERP-only.';
}

export function acNotCarriedReason(notCarried: readonly string[]): string | null {
  if (!notCarried.length) return null;
  return 'sent, but not everything on it reached the accounts — '
    + notCarried.join('; ')
    + '. The document itself transferred; these are fields on it that did not.';
}

export function isRequeuedNote(lastError: string | null | undefined): boolean {
  return (lastError ?? '').startsWith(REQUEUE_NOTE_PREFIX);
}

export function acOutboxState(
  status: string,
  lastError: string | null | undefined,
): AcOutboxState | string {
  if (isRequeuedNote(lastError) && (status === 'skipped' || status === 'failed')) return 'requeued';
  return status;
}

export function classifyAcSkip(
  lastError: string | null | undefined,
): { kind: string; remedy: string | null } {
  const text = lastError ?? '';
  for (const k of AC_SKIP_KINDS) {
    if (text.includes(k.needle)) return { kind: k.kind, remedy: k.remedy };
  }
  return { kind: AC_SKIP_UNRECOGNISED, remedy: null };
}

export function acNeedsAttention(
  status: string,
  lastError: string | null | undefined,
): boolean {
  const state = acOutboxState(status, lastError);
  return state === 'failed' || state === 'skipped';
}

export const AC_REQUEUEABLE_OPS = ['create_so', 'create_po'] as const;

/**
 * The operations that have NO create of their own — AutoCount builds their
 * document by TRANSFERRING a source document's lines, and the payload the ERP
 * composed is the whole instruction.
 *
 * They are re-sendable under a strictly narrower condition than the two creates,
 * and the condition is the subject of `acRowIsRequeueable` below: only a FAILED
 * one, never a skipped one. See requeueOneRow for the full argument — the short
 * version is that a `skipped` transfer row was refused by the DOCUMENT's shape
 * and a `failed` one was refused by the SERVICE, and only the second of those
 * stops being true when the shop-floor host is rebuilt.
 *
 * `so_to_po` is in this list for the same structural reason the four conversions
 * are: it is AddSOToPOTransferDetail, it carries a `fromDoc`, and its payload is
 * a composed transfer. It is written by enqueuePoCreate, which records its own
 * refusals under `create_po`, so no `skipped` row can ever carry this op.
 */
export const AC_TRANSFER_OPS = [
  'so_to_do', 'po_to_gr', 'do_to_iv', 'gr_to_pi', 'so_to_po',
] as const;

export function acRowCanSendNow(
  status: string,
  lastError: string | null | undefined,
  attempts: number,
): boolean {
  if (acOutboxState(status, lastError) !== 'pending') return false;
  return attempts < AC_MAX_ATTEMPTS;
}

export function acRowIsRequeueable(
  op: string,
  status: string,
  lastError: string | null | undefined,
): boolean {
  const state = acOutboxState(status, lastError);
  if ((AC_REQUEUEABLE_OPS as readonly string[]).includes(op)) {
    return state === 'failed' || state === 'skipped';
  }
  if ((AC_TRANSFER_OPS as readonly string[]).includes(op)) {
    return state === 'failed' || state === 'skipped';
  }
  if (op === 'edit') return state === 'failed' || state === 'skipped';
  return false;
}

export function acRefusalPredatesArrival(
  rowCreatedAt: string | null | undefined,
  newestArrivalAt: string | null | undefined,
): boolean {
  if (!rowCreatedAt || !newestArrivalAt) return false;
  const row = Date.parse(rowCreatedAt);
  const arrived = Date.parse(newestArrivalAt);
  if (!Number.isFinite(row) || !Number.isFinite(arrived)) return false;
  return row < arrived;
}
