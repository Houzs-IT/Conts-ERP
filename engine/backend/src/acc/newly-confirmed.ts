/* The receipts one request turned formal, for what follows once it is over: a renovation instalment that is now paid in
   full gets its invoice (scm/routes/renovation-auto-bill). Money is confirmed on Official receipts, in bank
   reconciliation and by card settlement, all through acc/receipts formaliseReceipt, so it is noted there once and no
   screen has to remember it. Kept against the request's own database client, which no other request shares. */

const noted = new WeakMap<object, Set<number>>();

export function noteNewlyConfirmed(sb: object, receiptId: number): void {
  const ids = noted.get(sb) ?? new Set<number>();
  ids.add(receiptId);
  noted.set(sb, ids);
}

/** The receipts noted so far, each handed out once. */
export function takeNewlyConfirmed(sb: object): number[] {
  const ids = [...(noted.get(sb) ?? [])];
  noted.delete(sb);
  return ids;
}
