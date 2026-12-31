/* A draft with no project is deleted, never cancelled, and can be restored for 7 days. Any other draft or sent quotation is cancelled, and keeps its number
   (owner, 26 Dec 2026).
   A cancelled one can be restored (owner, 27 Dec 2026), back to the status it had before the cancel.
   The words are the same on the quotation page, its quick view and the phone. */
import type { ConfirmOpts } from '../../vendor/scm/lib/dialog-service';
import type { PromptOpts } from '../../vendor/scm/components/PromptDialog';
import type { QuotationCancellation, QuotationDeletion, QuotationStatus } from '../../lib/renovation/api';
import { fmtDate } from '../../vendor/shared/format';

type QuotationState = { status: QuotationStatus; lockedAt: string | null; projectId: number | null };

export const isDeletable = (quotation: QuotationState): boolean =>
  !quotation.lockedAt && quotation.status === 'DRAFT' && quotation.projectId === null;

/** Only a draft or sent quotation can be cancelled, never an accepted one or one made into a sales order. */
export const isCancellable = (quotation: QuotationState): boolean =>
  !quotation.lockedAt && (quotation.status === 'DRAFT' || quotation.status === 'SENT') && !isDeletable(quotation);

/** Restore is offered on a cancelled or deleted quotation, wherever Cancel or Delete is offered on a draft or sent one. */
export const isRestorable = (status: QuotationStatus, lockedAt: string | null): boolean =>
  !lockedAt && (status === 'CANCELLED' || status === 'DELETED');

export const deleteConfirm = (quoteNo: string): ConfirmOpts => ({
  title: `Delete quotation ${quoteNo}?`,
  body: 'It moves to Deleted and can be restored for 7 days. After that it is permanently deleted with its lines, revisions and files.',
  confirmLabel: 'Delete quotation',
  cancelLabel: 'Go back',
  danger: true,
});

/** The question before cancelling; the optional reason is kept on the status change's audit row. */
export const cancelPrompt = (quoteNo: string): PromptOpts => ({
  title: `Cancel quotation ${quoteNo}?`,
  body: 'It stays in the list under Cancelled, with its number, and no longer counts in the open value. '
    + 'If it was cancelled by mistake, you can restore it later.',
  placeholder: 'Reason (optional)',
  confirmLabel: 'Cancel quotation',
});

/** The question before restoring, which says what the quotation goes back to being. */
export const restoreConfirm = (quoteNo: string, status: QuotationStatus): ConfirmOpts => ({
  title: `Restore quotation ${quoteNo}?`,
  body: status === 'DELETED' ? 'It goes back to Draft, with its lines, revisions and files.' : 'It goes back to what it was before it was cancelled, counts in the open value again, '
    + 'and can be sent, accepted or revised as before.',
  confirmLabel: 'Restore quotation',
});

// The banner is read on a quotation that is already cancelled, so it says what can be done now, not "if by mistake".
const CANCELLED_AFTER = 'It keeps its number, and Restore quotation puts it back as it was.';

/** The banner on a cancelled quotation: who cancelled it, on which day and, when one was typed, why, as the audit log
 *  holds them ("Cancelled by Lee Wei Siang on 26/12/2026: made by mistake."), then what that means. A quotation
 *  cancelled, restored and cancelled again shows the latest cancel, which is the one the server reads. */
export function cancelledNotice(c: QuotationCancellation | null | undefined): string {
  if (!c) return `This quotation was cancelled. ${CANCELLED_AFTER}`;
  const reason = c.reason ? `: ${c.reason}${/[.!?]$/.test(c.reason) ? '' : '.'}` : '.';
  return `Cancelled${c.by ? ` by ${c.by}` : ''} on ${fmtDate(c.on)}${reason} ${CANCELLED_AFTER}`;
}

export function deletedNotice(d: QuotationDeletion | null | undefined): string {
  if (!d) return 'This quotation was deleted. Restore quotation puts it back as a draft.';
  return `Deleted${d.by ? ` by ${d.by}` : ''} on ${fmtDate(d.on)}. It can be restored until ${fmtDate(d.restorableUntil)}, then it is permanently deleted.`;
}
