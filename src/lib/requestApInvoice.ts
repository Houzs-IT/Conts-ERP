/* A request to finance paid through an AP invoice (chew, 15 Nov 2026; engine conts/request-ap-invoice.ts): finance books
   the bill (a quotation first, for a deposit), the request follows it, and the balance of a paid deposit is asked for
   from the deposit request with nothing filled in again. */

interface Bill { invoiceNumber: string; provisional: boolean; totalSen: number; paidSen: number }
interface Q { type: string; status: string; amountSen?: number; note?: string | null; apInvoice?: Bill | null; balanceRequests?: { status: string }[] }

const OPEN = new Set(['SUBMITTED', 'PART_PAID']);

/** The bill or quotation total a deposit was asked against, from the note the form writes ("Deposit 50% of RM 1,580.00",
 *  "Deposit of RM 1,580.00"); null when it says none (as the engine reads it: request-ap-invoice.ts quoteTotalOfNote). */
export function quoteTotalOfNote(note: string | null | undefined): number | null {
  const m = /^\s*Deposit (?:[\d.]+% )?of RM\s?([\d,]+(?:\.\d{1,2})?)/i.exec(note ?? '');
  if (!m) return null;
  const sen = Math.round(Number(m[1]!.replace(/,/g, '')) * 100);
  return Number.isFinite(sen) && sen > 0 ? sen : null;
}

/** What the balance asks for: what the bill still owes, less a paid deposit finance has not knocked off against it yet
 *  (as the engine counts it: request-ap-invoice.ts balanceRequestHandler). A deposit paid by its own voucher with no
 *  bill: the rest of the total its note names (finance, 7 Dec 2026: PRQ-2611-258). */
export const balanceSen = (q: Q): number => {
  if (!q.apInvoice) {
    const total = q.type === 'DEPOSIT' && q.status === 'PAID' ? quoteTotalOfNote(q.note) : null;
    return total == null ? 0 : Math.max(0, total - (q.amountSen ?? 0));
  }
  const deposit = q.type === 'DEPOSIT' && q.status === 'PAID' ? q.amountSen ?? 0 : 0;
  return Math.max(0, q.apInvoice.totalSen - Math.max(q.apInvoice.paidSen, deposit));
};

/** A paid deposit whose bill (or, with none, the total its note names) still owes something, with no balance asked for
 *  or paid yet: "Ask for the balance". */
export const canAskBalance = (q: Q): boolean =>
  q.type === 'DEPOSIT' && (q.status === 'PAID' || q.status === 'PART_PAID') && balanceSen(q) > 0
  && !(q.balanceRequests ?? []).some(b => OPEN.has(b.status) || (!q.apInvoice && b.status === 'PAID'));

/** One paid through a bill is changed on the bill, not withdrawn or sent again from here. */
export const onBill = (q: Q): boolean => !!q.apInvoice;

/** The bill as the request shows it: "HCAPI-2611-004 (quotation)". */
export function billLabel(q: Q): string | null {
  const bill = q.apInvoice;
  if (!bill) return null;
  const quote = bill.provisional === true;
  return quote ? bill.invoiceNumber + ' (quotation)' : bill.invoiceNumber;
}

type AskedLine = { amountSen?: number; description?: string | null };
const lineKey = (l: AskedLine) => `${Number(l.amountSen ?? 0)}|${String(l.description ?? '').trim()}`;

/** Changed by its bill or voucher: what was first asked differs from what it asks now. A voucher keeps the first ask
 *  the moment it is made, so a copy that matches what is asked now is not a change (staff, 24 Dec 2026: "Updated from
 *  the invoice" showed on a request nobody changed). Without the lines to compare, a kept copy reads as changed. */
export const updatedFromBill = (q: { amountSen: number; askedAmountSen?: number | null; askedLines?: unknown[] | null; lines?: AskedLine[] }): boolean => {
  if (!Array.isArray(q.askedLines) || q.askedLines.length === 0) return false;
  if (q.askedAmountSen != null && Number(q.askedAmountSen) !== q.amountSen) return true;
  if (!q.lines) return true;
  const asked = (q.askedLines as AskedLine[]).map(lineKey).sort().join('/');
  return asked !== q.lines.map(lineKey).sort().join('/');
};
