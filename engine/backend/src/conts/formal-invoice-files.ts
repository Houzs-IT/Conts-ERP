// Conts only (not part of Houzs's code): the formal invoice's papers onto its AP invoice, in place of the quotation's
// (finance, 28 Dec 2026: "replace the quotation with invoice"). Runs once the quotation on a bill was replaced: by the
// Check button (formal-invoice-check.ts), or after the AP invoice's own form was saved, as a call of its own:
//   POST /ap-invoices/:id/formal-invoice-papers
// Not inside the AP invoice's edit: the AI connector may edit a bill and must never delete anything.
//
// Only copies are taken off the bill: a paper goes only when the request still holds the same one (name and size), and
// only once every formal invoice paper is on the bill. A paper attached to the bill by hand stays. Best effort: whatever
// fails leaves the bill's papers as they were, or with both.
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { copyPapers, toBill } from './copy-papers';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Paper = { id: string; request_id: string; file_name: string; byte_size: number; official_doc: boolean | null };
type BillPaper = { id: string; file_key: string; file_name: string; size_bytes: number };
const same = (p: Paper, b: BillPaper) => p.file_name === b.file_name && Number(p.byte_size) === Number(b.size_bytes);

export async function formalInvoiceFilesBestEffort(c: any, sb: any, companyId: number, billId: string): Promise<void> {
  try {
    const { data: reqs, error: rErr } = await sb.from('payment_requests').select('id').eq('company_id', companyId).eq('ap_invoice_id', billId);
    if (rErr) throw new Error(rErr.message);
    const ids = ((reqs ?? []) as Array<{ id: string }>).map(r => r.id);
    if (!ids.length) return;
    const onBill = async (): Promise<BillPaper[]> => {
      const { data, error } = await sb.from('acc_ap_invoice_files').select('id, file_key, file_name, size_bytes').eq('company_id', companyId).eq('ap_invoice_id', billId);
      if (error) throw new Error(error.message);
      return (data ?? []) as BillPaper[];
    };
    const { data: papers, error: pErr } = await sb.from('payment_request_files').select('id, request_id, file_name, byte_size, official_doc').in('request_id', ids);
    if (pErr) throw new Error(pErr.message);
    const all = (papers ?? []) as Paper[];
    const formal = all.filter(p => p.official_doc === true);
    if (!formal.length) return;
    const had = await onBill();
    const missing = formal.filter(p => !had.some(b => same(p, b)));
    if (missing.length) {
      const n = await copyPapers(c, sb, companyId, { requestIds: ids, fileIds: missing.map(p => p.id) }, toBill(billId));
      if (n !== missing.length) return;
    }
    const quotation = all.filter(p => p.official_doc !== true);
    for (const b of had) {
      if (!quotation.some(p => same(p, b)) || formal.some(p => same(p, b))) continue;
      const { error } = await sb.from('acc_ap_invoice_files').delete().eq('company_id', companyId).eq('id', b.id);
      if (error) throw new Error(error.message);
      await c.env?.SLIPS?.delete(b.file_key);
    }
  } catch (e) {
    console.warn('[formal-invoice] papers not moved onto the bill:', e instanceof Error ? e.message : e);
  }
}

export const formalInvoicePapersHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data } = await sb.from('ap_invoices').select('id, status, provisional').eq('company_id', co.companyId).eq('id', String(c.req.param('id'))).maybeSingle();
  const bill = data as { id: string; status: string; provisional: boolean | null } | null;
  if (!bill) return c.json({ error: 'not_found', message: 'That AP invoice was not found.' }, 404);
  if (bill.status === 'CANCELLED' || bill.provisional === true) return c.json({ error: 'still_quotation', message: 'Its quotation was not replaced.' }, 409);
  await formalInvoiceFilesBestEffort(c, sb, co.companyId, bill.id);
  return c.json({ ok: true });
};
