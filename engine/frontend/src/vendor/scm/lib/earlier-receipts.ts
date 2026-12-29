/** An AutoCount receipt from before go-live, as GET /mfg-sales-orders/:docNo sends it (paid_before_golive_receipts, oldest
 *  first): sent only when the order's receipts add up to its paid_before_golive_sen, so a reader shows a line for each, or
 *  one line for the figure when there are none. `method`: how the money came in, where it is known. */
export type EarlierReceipt = { received_on: string; receipt_no: string; method: string | null; amount_sen: number };
