/* Quotations are never deleted (owner, 26 Dec 2026): a draft or sent one is cancelled instead, and keeps its number.
   The words are the same on the quotation page, its quick view and the phone. */
import type { PromptOpts } from '../../vendor/scm/components/PromptDialog';
import type { QuotationCancellation, QuotationStatus } from '../../lib/renovation/api';
import { fmtDate } from '../../vendor/shared/format';

/** Only a draft or sent quotation can be cancelled, never an accepted one or one made into a sales order. */
export const isCancellable = (status: QuotationStatus, lockedAt: string | null): boolean =>
  !lockedAt && (status === 'DRAFT' || status === 'SENT');

/** The question before cancelling; the optional reason is kept on the status change's audit row. */
export const cancelPrompt = (quoteNo: string): PromptOpts => ({
  title: `Cancel quotation ${quoteNo}?`,
  body: 'It stays in the list under Cancelled, with its number, and no longer counts in the open value. '
    + 'It cannot be sent, accepted or revised after this.',
  placeholder: 'Reason (optional)',
  confirmLabel: 'Cancel quotation',
});

const CANCELLED_AFTER = 'It keeps its number and can no longer be sent, accepted or revised.';

/** The banner on a cancelled quotation: who cancelled it, on which day and, when one was typed, why, as the audit log
 *  holds them ("Cancelled by Lee Wei Siang on 26/12/2026: made by mistake."), then what that means. */
export function cancelledNotice(c: QuotationCancellation | null | undefined): string {
  if (!c) return `This quotation was cancelled. ${CANCELLED_AFTER}`;
  const reason = c.reason ? `: ${c.reason}${/[.!?]$/.test(c.reason) ? '' : '.'}` : '.';
  return `Cancelled${c.by ? ` by ${c.by}` : ''} on ${fmtDate(c.on)}${reason} ${CANCELLED_AFTER}`;
}
