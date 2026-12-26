/* Quotations are never deleted (owner, 26 Dec 2026): a draft or sent one is cancelled instead, and keeps its number.
   The words are the same on the quotation page and on the phone. */
import type { PromptOpts } from '../../vendor/scm/components/PromptDialog';
import type { QuotationStatus } from '../../lib/renovation/api';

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

export const CANCELLED_NOTICE = 'This quotation was cancelled. It keeps its number and can no longer be sent, accepted or revised.';
