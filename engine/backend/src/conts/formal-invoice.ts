export type OfficialDoc = 'OWED' | 'RECEIVED' | 'CHECKED';
const STATES: ReadonlySet<string> = new Set<OfficialDoc>(['OWED', 'RECEIVED', 'CHECKED']);

export const OFFICIAL_DOC_COLS = 'official_doc, official_doc_note, official_doc_at, official_doc_by';
export type OfficialDocRow = { official_doc?: string | null; official_doc_note?: string | null; official_doc_at?: string | null; official_doc_by?: string | null };

export type FormalInvoice = { state: OfficialDoc; note: string | null; at: string | null; by: string | null; auto: boolean };

export function markedFormalInvoice(r: OfficialDocRow): FormalInvoice | null {
  const s = r.official_doc;
  if (!s || !STATES.has(s)) return null;
  return { state: s as OfficialDoc, note: r.official_doc_note ?? null, at: r.official_doc_at ?? null, by: r.official_doc_by ?? null, auto: false };
}

export type BillForFormalInvoice = { status: string; provisional: boolean | null; payment_request_id?: string | null };

export const owedOnQuotation = (requestId: string, bill: BillForFormalInvoice | null | undefined): boolean =>
  !!bill && bill.status === 'PAID' && bill.provisional === true && bill.payment_request_id === requestId;

export function requestFormalInvoice(r: OfficialDocRow & { id: string }, bill: BillForFormalInvoice | null | undefined, paperWithBalance: boolean): FormalInvoice | null {
  const marked = markedFormalInvoice(r);
  if (marked) return marked;
  if (!owedOnQuotation(r.id, bill)) return null;
  return { state: paperWithBalance ? 'RECEIVED' : 'OWED', note: null, at: null, by: null, auto: true };
}

export const formalInvoiceOpen = (f: FormalInvoice | null | undefined): boolean => !!f && (f.state === 'OWED' || f.state === 'RECEIVED');

export const DEAD_REQUEST: ReadonlySet<string> = new Set(['WITHDRAWN', 'REJECTED']);
export const DEAD_RECEIPT: ReadonlySet<string> = new Set(['REJECTED', 'REPLACED']);

export const NOTE_MAX = 300;
export const noteOf = (v: unknown): string | null => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || null;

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
