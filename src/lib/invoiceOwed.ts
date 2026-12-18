/**
 * Formal invoices owed (chew, 18 Dec 2026; engine conts/formal-invoice.ts): what finance marked as having no formal
 * invoice, or paid on a quotation, listed for the person on My claims (Invoice owed) and the portal's Receipts, until
 * finance has checked the one sent. lib/claims.ts sendFormalInvoice sends it.
 */
import type { ClaimLine, FormalInvoice, PaymentRequest, Receipt } from './claims';

/** GET /claims/formal-invoices: the person's requests and receipts whose formal invoice is owed, or sent and waiting for
 *  finance; every month. */
export interface InvoicesOwed { requests: PaymentRequest[]; receipts: Receipt[] }
/** One of them, as My claims (Invoice owed) and the portal list it. `quotation`: the AP invoice it was paid on, while it is
 *  still a quotation. */
export interface OwedItem {
  kind: 'request' | 'receipt'; id: string; no: string; on: string; from: string; what: string; amountSen: number;
  formalInvoice: FormalInvoice; quotation: string | null;
}
const what = (lines: ClaimLine[]) => lines.map(l => l.description).filter(Boolean).join('; ');
/** Owed ones first (they wait on the person), then those sent; newest first in each. */
export function owedItems(d: InvoicesOwed | null | undefined): OwedItem[] {
  if (!d) return [];
  const items: OwedItem[] = [
    ...d.requests.flatMap(q => (q.formalInvoice ? [{ kind: 'request' as const, id: q.id, no: q.requestNo, on: q.createdAt.slice(0, 10), from: q.payeeName, what: what(q.lines),
      amountSen: q.amountSen, formalInvoice: q.formalInvoice, quotation: q.apInvoice?.provisional ? q.apInvoice.invoiceNumber : null }] : [])),
    ...d.receipts.flatMap(r => (r.formalInvoice ? [{ kind: 'receipt' as const, id: r.id, no: r.receiptNo, on: r.spendDate, from: r.vendorName ?? '', what: what(r.lines),
      amountSen: r.amountSen, formalInvoice: r.formalInvoice, quotation: null }] : [])),
  ];
  const waiting = (o: OwedItem) => (o.formalInvoice.state === 'OWED' ? 0 : 1);
  return items.sort((a, b) => waiting(a) - waiting(b) || b.on.localeCompare(a.on) || b.no.localeCompare(a.no));
}
/** Where it stands, for the person, in a few words. */
export function owedWords(o: Pick<OwedItem, 'formalInvoice' | 'quotation'>): string {
  const f = o.formalInvoice;
  if (f.state === 'RECEIVED') return 'Sent. Waiting for finance to check it.';
  if (f.state === 'CHECKED') return 'Finance has it.';
  if (f.note) return `Finance asked for: ${f.note}`;
  return f.auto ? `Paid on ${o.quotation ? `the quotation ${o.quotation}` : 'a quotation'}: send the supplier's formal invoice.` : 'Finance needs the formal invoice.';
}
