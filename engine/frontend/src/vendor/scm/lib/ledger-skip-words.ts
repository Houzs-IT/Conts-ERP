/* What a purchase invoice's ledger refusal means, in a sentence (experience lift, card W-C, walk ref W3-28).
 *
 * The server answers a post with a status code when the payables entry is not booked (backend
 * scm/routes/accounting.ts, PostPiResult). The New purchase invoice dialog printed that code as it came:
 * "Created, but it is not in the ledger yet: zero_total". Every code now has its sentence here, and a code this
 * list does not know still reads as a sentence, never as the code. ledgerSkipWords.test.ts reads the server's union
 * and fails when a new code has no sentence. */

/** Each refusal the server can answer, with what it means and what to do. */
export const LEDGER_SKIP_SENTENCE = {
  zero_total: 'This invoice is RM 0.00, so nothing was posted to the accounts. Enter the unit price and it will post.',
  group_unbound: 'An item group on this invoice has no accounts set, so nothing was posted. Set them under Item group accounts, then post again.',
  no_lines: 'This invoice has no lines, so nothing was posted to the accounts.',
  line_ungrouped: 'A line on this invoice has no item group, so nothing was posted. Give its product a group, then post again.',
  invoice_not_found: 'The invoice could not be found, so nothing was posted to the accounts.',
  je_insert_failed: 'The accounts could not be updated just now. Open the invoice and post it again; if it keeps failing, tell IT.',
  lines_insert_failed: 'The accounts could not be updated just now. Open the invoice and post it again; if it keeps failing, tell IT.',
  post_failed: 'The accounts could not be updated just now. Open the invoice and post it again; if it keeps failing, tell IT.',
} as const satisfies Record<string, string>;

export type LedgerSkipStatus = keyof typeof LEDGER_SKIP_SENTENCE;

const UNKNOWN = 'Nothing was posted to the accounts. Open the invoice and post it again; if it keeps failing, tell IT.';

/** The sentence for a refusal. The server's own reason is added only when it is a sentence (it names the group
 *  that has no account, for example), never when it is a bare code. */
export function ledgerSkipSentence(status: string | null | undefined, reason?: string | null): string {
  const sentence = (status && (LEDGER_SKIP_SENTENCE as Record<string, string>)[status]) || UNKNOWN;
  const extra = (reason ?? '').trim();
  return extra && /\s/.test(extra) && !/^[a-z_]+$/.test(extra) ? `${sentence} (${extra.replace(/\.$/, '')}.)` : sentence;
}
