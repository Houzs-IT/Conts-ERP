// Conts: the one pair of words for the state of a customer payment (backend conts/customer-money.ts). Money received
// said "Received" and Official receipts said "Draft" for the same money (W5-36).
export const WAITING_FOR_FINANCE = 'Received - waiting for finance to confirm';
export const CONFIRMED_BY_FINANCE = 'Confirmed';

/** An official receipt's state in those words. */
export const receiptStatusWords = (status: string | null | undefined): string => (status === 'FORMAL' ? CONFIRMED_BY_FINANCE : WAITING_FOR_FINANCE);

/** For the Debtor aging and the Customer ledger, which read the ledger and so still count unconfirmed money as owed.
    Null when there is none. */
export const unconfirmedReceivedLine = (u: { count: number; sen: number } | null | undefined, fmt: (sen: number) => string): string | null =>
  (u && u.count > 0 ? `of which RM ${fmt(u.sen)} received, waiting for finance to confirm (${u.count} payment${u.count === 1 ? '' : 's'})` : null);
