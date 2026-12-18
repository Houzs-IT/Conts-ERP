// Conts only (not part of Houzs's code): a formal invoice still owed on what staff send finance (chew, 18 Dec 2026:
// "如果任何人submit 上来没有正单（invoice），我finance mark 了后submit 的人要可以看到"; "他们要在这边多一个tab看到那些要补的
// request，只是补罢了我这里就会看到了"). A payment request, a claim or a petty cash receipt carries the three states the AP
// invoice and the payment voucher already have (official_doc, migration 0499):
//   OWED      finance marked it, with what is wanted (official_doc_note);
//   RECEIVED  the person sent the formal invoice from My claims (its files are flagged official_doc);
//   CHECKED   finance accepted it, or replaced the AP invoice's quotation with it.
// A request paid in full through an AP invoice that is still a quotation owes it with no mark (chew agreed, 18 Dec 2026:
// 钱已经全付、AP invoice 还是报价单的，自动算进去). The routes are formal-invoice-routes.ts.

export type OfficialDoc = 'OWED' | 'RECEIVED' | 'CHECKED';
const STATES: ReadonlySet<string> = new Set<OfficialDoc>(['OWED', 'RECEIVED', 'CHECKED']);

/** The columns a request or receipt keeps it in. */
export const OFFICIAL_DOC_COLS = 'official_doc, official_doc_note, official_doc_at, official_doc_by';
export type OfficialDocRow = { official_doc?: string | null; official_doc_note?: string | null; official_doc_at?: string | null; official_doc_by?: string | null };

/** What the screens show: the state, what finance asked for, the last change and who made it; `auto` when it is owed
 *  with no mark, on a quotation paid in full. */
export type FormalInvoice = { state: OfficialDoc; note: string | null; at: string | null; by: string | null; auto: boolean };

/** Its mark, when it has one. */
export function markedFormalInvoice(r: OfficialDocRow): FormalInvoice | null {
  const s = r.official_doc;
  if (!s || !STATES.has(s)) return null;
  return { state: s as OfficialDoc, note: r.official_doc_note ?? null, at: r.official_doc_at ?? null, by: r.official_doc_by ?? null, auto: false };
}

/** The bill a request is paid through, as far as this needs it. */
export type BillForFormalInvoice = { status: string; provisional: boolean | null; payment_request_id?: string | null };

/** Owed on its quotation: the AP invoice made from this request (a balance shares its deposit's bill and owes nothing of
 *  its own), still a quotation and paid in full. */
export const owedOnQuotation = (requestId: string, bill: BillForFormalInvoice | null | undefined): boolean =>
  !!bill && bill.status === 'PAID' && bill.provisional === true && bill.payment_request_id === requestId;

/** A request's: its mark, else owed on its quotation. Already in when a balance asked on it brought papers: the formal
 *  invoice may come with the balance (request-ap-invoice.ts, "Attach the formal invoice"). */
export function requestFormalInvoice(r: OfficialDocRow & { id: string }, bill: BillForFormalInvoice | null | undefined, paperWithBalance: boolean): FormalInvoice | null {
  const marked = markedFormalInvoice(r);
  if (marked) return marked;
  if (!owedOnQuotation(r.id, bill)) return null;
  return { state: paperWithBalance ? 'RECEIVED' : 'OWED', note: null, at: null, by: null, auto: true };
}

/** Still to be done: owed, or sent and waiting for finance. */
export const formalInvoiceOpen = (f: FormalInvoice | null | undefined): boolean => !!f && (f.state === 'OWED' || f.state === 'RECEIVED');

/** Nothing is owed on these any more. */
export const DEAD_REQUEST: ReadonlySet<string> = new Set(['WITHDRAWN', 'REJECTED']);
export const DEAD_RECEIPT: ReadonlySet<string> = new Set(['REJECTED', 'REPLACED']);

/** What finance wrote when marking it: one line, at most 300 characters (0499). */
export const NOTE_MAX = 300;
export const noteOf = (v: unknown): string | null => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || null;

/** A quotation replaced by its formal invoice on the AP invoice (ap-invoices.ts): every request paid through that bill
 *  has its formal invoice, so a mark still open on one is accepted, by whoever replaced it. Best effort: a failure leaves
 *  the mark for finance to accept by hand. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes that call this
export async function formalInvoiceBookedBestEffort(sb: any, billId: string, by: string): Promise<void> {
  try {
    const at = new Date().toISOString();
    const { error } = await sb.from('payment_requests').update({ official_doc: 'CHECKED', official_doc_at: at, official_doc_by: by.slice(0, 200), updated_at: at })
      .eq('ap_invoice_id', billId).in('official_doc', ['OWED', 'RECEIVED']);
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn('[formal-invoice] marks on the bill not accepted:', e instanceof Error ? e.message : e);
  }
}
