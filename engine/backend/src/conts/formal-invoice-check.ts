// Conts only (not part of Houzs's code): the Check button on the Formal invoices tab (finance, 28 Dec 2026: "if its correct
// then finance will click on the check button, then the system would auto untick the quotation label or turn into invoice,
// and replace the quotation with invoice"). For a request whose AP invoice is still a quotation:
//   POST /accounting/payment-requests/:id/formal-invoice/read     read the invoice sent (number, date, total), once per
//                                                                 paper; kept on the request (migration 0554)
//   POST /accounting/payment-requests/:id/formal-invoice/replace  { invoiceNumber, invoiceDate } the quotation becomes
//                                                                 the formal invoice, as Edit on the AP invoice does it
//                                                                 (contra and re-post on the invoice's date); its papers
//                                                                 follow (formal-invoice-files.ts)
// One press is enough only when nothing needs a person: `readProblem` says what does, and the list then offers the AP
// invoice's form instead. The number and date replaced with are the ones kept here; the ones finance saw come back only
// to prove they are the same.
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { todayMyt } from '../scm/lib/my-time';
import { toBase64 } from '../scm/lib/scan-ocr';
import { fmtSen } from '../scm/shared/format';
import { BILL_MODEL, MAX_FILES_PER_BILL, extractOneBill, type BillExtraction } from '../acc/bill-extract';
import { requestAiTag } from '../services/aiUsage';
import { formalInvoiceFilesBestEffort } from './formal-invoice-files';
import { EDIT_KEY } from './petty-cash-routes';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;

/** What was read, as kept: `files` are the papers it was read from. */
export type FormalReading = { files: string[]; kind: BillExtraction['documentKind']; number: string | null; date: string | null; totalSen: number | null; currency: string };
/** What the list shows; `problem` says why one press is not enough. */
export type FormalRead = { number: string | null; date: string | null; totalSen: number | null; problem: string | null };
type Bill = { id: string; invoice_number: string; status: string; provisional: boolean | null; total_sen: number; payment_request_id: string | null; request_part?: number | null };

const NOT_INVOICE: Partial<Record<BillExtraction['documentKind'], string>> = {
  quotation: 'a quotation', proforma: 'a proforma', statement: 'a statement', payment_proof: 'a payment proof', summary: 'a summary',
};

export function readProblem(r: FormalReading, billTotalSen: number, today: string): string | null {
  const not = NOT_INVOICE[r.kind];
  if (not) return `This reads as ${not}, not an invoice`;
  if (!r.number && !r.date && r.totalSen == null) return 'Could not be read';
  if (r.currency !== 'MYR') return `The invoice is in ${r.currency}`;
  if (r.totalSen == null) return 'The total could not be read';
  if (r.totalSen !== billTotalSen) return `Total is ${fmtSen(r.totalSen)}, not ${fmtSen(billTotalSen)}`;
  if (!r.number) return 'The invoice number could not be read';
  if (!r.date) return 'The invoice date could not be read';
  if (r.date > today) return 'The invoice date is in the future';
  return null;
}
const shown = (r: FormalReading, bill: Bill): FormalRead => ({
  number: r.number, date: r.date, totalSen: r.totalSen,
  problem: bill.request_part ? 'Split into two AP invoices: change each one' : readProblem(r, Number(bill.total_sen), todayMyt()),
});
const samePapers = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
const asReading = (v: unknown): FormalReading | null => (v && typeof v === 'object' && Array.isArray((v as FormalReading).files) ? v as FormalReading : null);

type Paper = { id: string; request_id: string; r2_key: string; file_name: string; mime: string };
const papersOf = async (sb: Db, ids: string[]): Promise<Paper[]> => {
  const { data, error } = await sb.from('payment_request_files').select('id, request_id, r2_key, file_name, mime').in('request_id', ids).eq('official_doc', true).order('id');
  if (error) throw new Error(error.message);
  return (data ?? []) as Paper[];
};
const BILL_COLS = 'id, invoice_number, status, provisional, total_sen, payment_request_id, request_part';

/** The readings kept for the requests listed, by request; one whose papers changed since is left out. Best effort: the list
 *  still opens without them. */
export async function keptReads(sb: Db, requestIds: string[]): Promise<Map<string, FormalRead>> {
  const out = new Map<string, FormalRead>();
  try {
    for (let i = 0; i < requestIds.length; i += 100) {
      const ids = requestIds.slice(i, i + 100);
      const { data, error } = await sb.from('payment_requests').select('id, ap_invoice_id, official_doc_read').in('id', ids);
      if (error) throw new Error(error.message);
      const rows = ((data ?? []) as Array<{ id: string; ap_invoice_id: string | null; official_doc_read: unknown }>).filter(r => r.ap_invoice_id && asReading(r.official_doc_read));
      if (!rows.length) continue;
      const [papers, { data: bills }] = await Promise.all([
        papersOf(sb, rows.map(r => r.id)), sb.from('ap_invoices').select(BILL_COLS).in('id', rows.map(r => r.ap_invoice_id)),
      ]);
      for (const r of rows) {
        const reading = asReading(r.official_doc_read)!;
        const bill = ((bills ?? []) as Bill[]).find(b => b.id === r.ap_invoice_id);
        if (bill && samePapers(reading.files, papers.filter(p => p.request_id === r.id).map(p => p.id))) out.set(r.id, shown(reading, bill));
      }
    }
  } catch (e) { console.warn('[formal-invoice] kept readings not loaded:', e instanceof Error ? e.message : e); }
  return out;
}

type Loaded = { companyId: number; sb: Db; no: string; id: string; bill: Bill; papers: Paper[]; kept: FormalReading | null };
/** The request, its quotation and the papers sent; or the refusal. */
async function load(c: Ctx): Promise<Loaded | Response> {
  if (!hasHouzsPerm(c, EDIT_KEY)) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data, error } = await sb.from('payment_requests').select('id, request_no, status, ap_invoice_id, official_doc, official_doc_read')
    .eq('company_id', co.companyId).eq('id', String(c.req.param('id'))).maybeSingle();
  if (error) return c.json({ error: 'load_failed', message: 'The request did not load. Try again.' }, 500);
  const r = data as { id: string; request_no: string; status: string; ap_invoice_id: string | null; official_doc: string | null; official_doc_read: unknown } | null;
  if (!r) return c.json({ error: 'not_found', message: 'That request was not found.' }, 404);
  if (r.official_doc !== 'RECEIVED' || r.status === 'WITHDRAWN' || r.status === 'REJECTED') {
    return c.json({ error: 'not_sent', message: `${r.request_no} has no formal invoice waiting to be checked. Open the list again.` }, 409);
  }
  const { data: b } = r.ap_invoice_id ? await sb.from('ap_invoices').select(BILL_COLS).eq('company_id', co.companyId).eq('id', r.ap_invoice_id).maybeSingle() : { data: null };
  const bill = b as Bill | null;
  if (!bill || bill.status === 'CANCELLED' || bill.provisional !== true) return c.json({ error: 'no_quotation', message: `${r.request_no} has no AP invoice that is still a quotation.` }, 409);
  const papers = await papersOf(sb, [r.id]);
  if (!papers.length) return c.json({ error: 'no_paper', message: `The formal invoice for ${r.request_no} has no file.` }, 409);
  const kept = asReading(r.official_doc_read);
  return { companyId: co.companyId, sb, no: r.request_no, id: r.id, bill, papers, kept: kept && samePapers(kept.files, papers.map(p => p.id)) ? kept : null };
}

export const readFormalInvoiceHandler = async (c: Ctx): Promise<Response> => {
  const x = await load(c);
  if (x instanceof Response) return x;
  if (x.kept) return c.json({ read: shown(x.kept, x.bill) });
  const key = (c.env as { ANTHROPIC_API_KEY?: string } | undefined)?.ANTHROPIC_API_KEY;
  if (!key) return c.json({ error: 'anthropic_key_missing', message: 'Reading invoices is not set up yet.' }, 503);
  const files: Array<{ name: string; mime: string; dataBase64: string }> = [];
  for (const p of x.papers.slice(0, MAX_FILES_PER_BILL)) {
    const obj = await c.env?.SLIPS?.get(p.r2_key);
    if (!obj) return c.json({ error: 'file_missing', message: 'The file could not be opened.' }, 502);
    files.push({ name: p.file_name, mime: p.mime, dataBase64: toBase64(await obj.arrayBuffer()) });
  }
  const got = await extractOneBill(key, files, requestAiTag(c, 'formal_invoice', BILL_MODEL));
  /* Trouble reaching the reader is not an answer: nothing is kept, and the next visit tries again. */
  if (!got.ok) return c.json({ error: 'not_read', message: 'The invoice could not be read just now.' }, 502);
  const e = got.extraction;
  const reading: FormalReading = { files: x.papers.map(p => p.id), kind: e.documentKind, number: e.invoiceNumber?.trim().toUpperCase() || null, date: e.invoiceDate, totalSen: e.totalSen, currency: e.currency };
  const { error } = await x.sb.from('payment_requests').update({ official_doc_read: reading }).eq('company_id', x.companyId).eq('id', x.id);
  if (error) return c.json({ error: 'save_failed', message: 'What was read could not be kept. Try again.' }, 500);
  return c.json({ read: shown(reading, x.bill) });
};

export const replaceQuotationHandler = async (c: Ctx): Promise<Response> => {
  const x = await load(c);
  if (x instanceof Response) return x;
  let b: { invoiceNumber?: unknown; invoiceDate?: unknown };
  try { b = await c.req.json(); } catch { b = {}; }
  const seen = x.kept ? shown(x.kept, x.bill) : null;
  if (!seen || seen.number !== b.invoiceNumber || seen.date !== b.invoiceDate) {
    return c.json({ error: 'changed', message: `${x.no}'s formal invoice changed since this list opened. Open the list again.` }, 409);
  }
  if (seen.problem) return c.json({ error: 'needs_fixing', message: `${seen.problem}. Open ${x.bill.invoice_number} and correct it there.` }, 409);
  /* Loaded here: ap-invoices.ts reaches back into this folder. */
  const { updateApInvoice } = await import('../scm/routes/ap-invoices');
  const res = await updateApInvoice(c, x.bill.id, { provisional: false, supplierInvoiceRef: seen.number, invoiceDate: seen.date });
  if (res.ok) await formalInvoiceFilesBestEffort(c, x.sb, x.companyId, x.bill.id);
  return res;
};
