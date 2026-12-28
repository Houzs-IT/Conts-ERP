import type { ClaimFile, ClaimLine, FormalInvoice, PaymentRequest, Receipt } from './claims';

export interface InvoicesOwed { requests: PaymentRequest[]; receipts: Receipt[] }
export interface OwedItem {
  kind: 'request' | 'receipt'; id: string; no: string; on: string; from: string; what: string; amountSen: number;
  formalInvoice: FormalInvoice; quotation: string | null; papers: ClaimFile[];
}
const papersOf = (files: ClaimFile[] | undefined) => (files ?? []).filter(f => !f.officialDoc);
const what = (lines: ClaimLine[]) => lines.map(l => l.description).filter(Boolean).join('; ');
export function owedItems(d: InvoicesOwed | null | undefined): OwedItem[] {
  if (!d) return [];
  const items: OwedItem[] = [
    ...d.requests.flatMap(q => (q.formalInvoice ? [{ kind: 'request' as const, id: q.id, no: q.requestNo, on: q.createdAt.slice(0, 10), from: q.payeeName, what: what(q.lines),
      amountSen: q.amountSen, formalInvoice: q.formalInvoice, quotation: q.apInvoice?.provisional ? q.apInvoice.invoiceNumber : null, papers: papersOf(q.files) }] : [])),
    ...d.receipts.flatMap(r => (r.formalInvoice ? [{ kind: 'receipt' as const, id: r.id, no: r.receiptNo, on: r.spendDate, from: r.vendorName ?? '', what: what(r.lines),
      amountSen: r.amountSen, formalInvoice: r.formalInvoice, quotation: null, papers: papersOf(r.files) }] : [])),
  ];
  const waiting = (o: OwedItem) => (o.formalInvoice.state === 'OWED' ? 0 : 1);
  return items.sort((a, b) => waiting(a) - waiting(b) || b.on.localeCompare(a.on) || b.no.localeCompare(a.no));
}
export function owedWords(o: Pick<OwedItem, 'formalInvoice' | 'quotation'>): string {
  const f = o.formalInvoice;
  if (f.state === 'RECEIVED') return 'Sent. Waiting for finance to check it.';
  if (f.state === 'CHECKED') return 'Finance has it.';
  if (f.note) return `Finance asked for: ${f.note}`;
  return f.auto ? `Paid on ${o.quotation ? `the quotation ${o.quotation}` : 'a quotation'}: send the supplier's formal invoice.` : 'Finance needs the formal invoice.';
}
export const owedFileHref = (o: Pick<OwedItem, 'kind' | 'id'>, fileId: string): string =>
  `/api/claims/${o.kind === 'request' ? 'requests' : 'receipts'}/${o.id}/files/${fileId}`;
