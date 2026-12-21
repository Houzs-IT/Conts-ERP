// Conts only (not part of Houzs's code): which customer account a new sales order is saved with (owner, 19 Dec 2026).
// "Copy to new SO" brought the copied order's customer account along. The next customer's name was typed over the old one
// and the account stayed, never shown, so payments were booked on somebody else.
//
// An account belongs to the customer it came with: it is sent only while the order still names that customer. A renovation
// project has an account of its own, so a copy brings none, except where it carries a cancelled order's money to the
// order that replaces it (?convert=): that is the same customer's.

export type CustomerAccount = { code: string; name: string };

const nameKey = (name: string): string => name.trim().replace(/\s+/g, " ").toUpperCase();

/** The account an order copied from this one starts with. */
export function copiedAccount(source: { debtor_code?: string | null; debtor_name?: string | null }, o: { renovation: boolean; movesMoney: boolean }): CustomerAccount | null {
  const code = (source.debtor_code ?? "").trim();
  if (!code || (o.renovation && !o.movesMoney)) return null;
  return { code, name: source.debtor_name ?? "" };
}

/** The code to save with the order, as it names its customer now; undefined lets the server find or open the account. */
export const accountToSend = (account: CustomerAccount | null, customerName: string): string | undefined =>
  (account && nameKey(account.name) === nameKey(customerName) ? account.code : undefined);
