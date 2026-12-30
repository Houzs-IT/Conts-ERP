/**
 * Formal invoices owed (chew, 18 Dec 2026; engine conts/formal-invoice.ts): what finance marked as having no formal
 * invoice, or paid on a quotation, listed for the person on My claims (Invoice owed) and the portal's Receipts, until
 * finance has checked the one sent. lib/claims.ts sendFormalInvoice sends it.
 */
import { dayInMalaysia } from './format';
import type { ClaimFile, ClaimLine, FormalInvoice, PaymentRequest, Receipt } from './claims';

/** GET /claims/formal-invoices: the person's requests and receipts whose formal invoice is owed, or sent and waiting for
 *  finance; every month. */
export interface InvoicesOwed { requests: PaymentRequest[]; receipts: Receipt[] }
/** One of them, as My claims (Invoice owed) and the portal list it. `quotation`: the AP invoice it was paid on, while it is
 *  still a quotation. `papers`: what the person sent with it (the quotation among them), for them to open again (chew, 18
 *  Dec 2026: requesters could not see the quotation they were asked to replace); the formal invoice sent later is left out. */
export interface OwedItem {
  kind: 'request' | 'receipt'; id: string; no: string; on: string; from: string; what: string; amountSen: number;
  formalInvoice: FormalInvoice; quotation: string | null; papers: ClaimFile[];
}
const papersOf = (files: ClaimFile[] | undefined) => (files ?? []).filter(f => !f.officialDoc);
const what = (lines: ClaimLine[]) => lines.map(l => l.description).filter(Boolean).join('; ');
/** Owed ones first (they wait on the person), then those sent; newest first in each. */
export function owedItems(d: InvoicesOwed | null | undefined): OwedItem[] {
  if (!d) return [];
  const items: OwedItem[] = [
    ...d.requests.flatMap(q => (q.formalInvoice ? [{ kind: 'request' as const, id: q.id, no: q.requestNo, on: dayInMalaysia(q.createdAt), from: q.payeeName, what: what(q.lines),
      amountSen: q.amountSen, formalInvoice: q.formalInvoice, quotation: q.apInvoice?.provisional ? q.apInvoice.invoiceNumber : null, papers: papersOf(q.files) }] : [])),
    ...d.receipts.flatMap(r => (r.formalInvoice ? [{ kind: 'receipt' as const, id: r.id, no: r.receiptNo, on: r.spendDate, from: r.vendorName ?? '', what: what(r.lines),
      amountSen: r.amountSen, formalInvoice: r.formalInvoice, quotation: null, papers: papersOf(r.files) }] : [])),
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
/** Where one of its papers opens, for the person who sent it: claims.ts requestFileHref or receiptFileHref (kept apart
 *  here so this file reads without the API client). */
export const owedFileHref = (o: Pick<OwedItem, 'kind' | 'id'>, fileId: string): string =>
  `/api/claims/${o.kind === 'request' ? 'requests' : 'receipts'}/${o.id}/files/${fileId}`;
