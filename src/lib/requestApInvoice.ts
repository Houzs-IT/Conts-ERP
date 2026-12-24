interface Bill { invoiceNumber: string; provisional: boolean; totalSen: number; paidSen: number }
interface Q { type: string; status: string; amountSen?: number; note?: string | null; apInvoice?: Bill | null; balanceRequests?: { status: string }[] }

const OPEN = new Set(['SUBMITTED', 'PART_PAID']);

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

export const canAskBalance = (q: Q): boolean =>
  q.type === 'DEPOSIT' && (q.status === 'PAID' || q.status === 'PART_PAID') && balanceSen(q) > 0
  && !(q.balanceRequests ?? []).some(b => OPEN.has(b.status) || (!q.apInvoice && b.status === 'PAID'));

export const onBill = (q: Q): boolean => !!q.apInvoice;

export function billLabel(q: Q): string | null {
  const bill = q.apInvoice;
  if (!bill) return null;
  const quote = bill.provisional === true;
  return quote ? bill.invoiceNumber + ' (quotation)' : bill.invoiceNumber;
}

export const updatedFromBill = (q: { amountSen: number; askedAmountSen?: number | null; askedLines?: unknown[] | null }): boolean =>
  Array.isArray(q.askedLines) && q.askedLines.length > 0;
