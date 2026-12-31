/* A quotation is never removed. A draft or sent one is marked rejected, with a reason, or cancelled, and keeps its number
   either way. A cancelled one can be restored to the status it had before the cancel.
   The words are the same on the quotation page, its quick view, the list and the phone. */
import type { ConfirmOpts } from '../../vendor/scm/lib/dialog-service';
import type { PromptOpts } from '../../vendor/scm/components/PromptDialog';
import type { QuotationCancellation, QuotationStatus } from '../../lib/renovation/api';
import { fmtDate } from '../../vendor/shared/format';

type QuotationState = { status: QuotationStatus; lockedAt: string | null };

const MAX_REJECT_REASON_LENGTH = 500;

const isAwaitingAnswer = (quotation: QuotationState): boolean =>
  !quotation.lockedAt && (quotation.status === 'DRAFT' || quotation.status === 'SENT');

/** Only a draft or sent quotation can be cancelled or rejected, never an accepted one or one made into a sales order. */
export const isCancellable = isAwaitingAnswer;
export const isRejectable = isAwaitingAnswer;

export const isRestorable = (status: QuotationStatus, lockedAt: string | null): boolean => !lockedAt && status === 'CANCELLED';

/** The question before cancelling; the optional reason is kept on the status change's audit row. */
export const cancelPrompt = (quoteNo: string): PromptOpts => ({
  title: `Cancel quotation ${quoteNo}?`,
  body: 'It stays in the list under Cancelled, with its number, and no longer counts in the open value. '
    + 'If it was cancelled by mistake, you can restore it later.',
  placeholder: 'Reason (optional)',
  confirmLabel: 'Cancel quotation',
});

export const rejectPrompt = (quoteNo: string): PromptOpts => ({
  title: `Reject quotation ${quoteNo}?`,
  body: 'It moves to Rejected and keeps its number.',
  placeholder: 'Reason',
  confirmLabel: 'Mark rejected',
  validate: (value) => {
    const reason = value.trim();
    if (!reason) return 'Enter a reason.';
    return reason.length > MAX_REJECT_REASON_LENGTH ? `Keep the reason to ${MAX_REJECT_REASON_LENGTH} characters or fewer.` : null;
  },
});

/** The question before restoring, which says what the quotation goes back to being. */
export const restoreConfirm = (quoteNo: string): ConfirmOpts => ({
  title: `Restore quotation ${quoteNo}?`,
  body: 'It goes back to what it was before it was cancelled, counts in the open value again, '
    + 'and can be sent, accepted or revised as before.',
  confirmLabel: 'Restore quotation',
});

// The banner is read on a quotation that is already cancelled, so it says what can be done now, not "if by mistake".
const CANCELLED_AFTER = 'It keeps its number, and Restore quotation puts it back as it was.';
const REJECTED_AFTER = 'Start a new revision to change it.';

/** "Cancelled by Lee Wei Siang on 26/12/2026: made by mistake." */
function statusChangeSentence(verb: 'Cancelled' | 'Rejected', change: QuotationCancellation): string {
  const reason = change.reason ? `: ${change.reason}${/[.!?]$/.test(change.reason) ? '' : '.'}` : '.';
  return `${verb}${change.by ? ` by ${change.by}` : ''} on ${fmtDate(change.on)}${reason}`;
}

/** The banner on a cancelled quotation: who cancelled it, on which day and, when one was typed, why, as the audit log
 *  holds them, then what that means. A quotation cancelled, restored and cancelled again shows the latest cancel, which
 *  is the one the server reads. */
export function cancelledNotice(cancellation: QuotationCancellation | null | undefined): string {
  return `${cancellation ? statusChangeSentence('Cancelled', cancellation) : 'This quotation was cancelled.'} ${CANCELLED_AFTER}`;
}

export function rejectedNotice(rejection: QuotationCancellation | null | undefined): string {
  return `${rejection ? statusChangeSentence('Rejected', rejection) : 'This quotation was rejected.'} ${REJECTED_AFTER}`;
}
