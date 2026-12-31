// Conts only (not part of Houzs's code): a supplier's revised quotation or invoice on a request already booked as an AP
// invoice (finance, 31 Dec 2026; migration 0587). The requester uploads it; the reviewer puts the PO right
// (request-revision-review.ts); finance checks the lines and accepts it (request-revision-finance.ts), and the bill, the
// ledger and what is still to pay follow.
//   POST /requests/:id/revision           { kind, newTotalSen, note, apInvoiceId?, files }   the requester sends it
//   POST /requests/:id/revision/withdraw  { }                                                taken back while with the reviewer
// One waits at a time on a request. Before the bill is made nothing here is needed: Edit on the request does it.
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { fmtSen } from '../scm/shared/format';
import { decodeFiles, removeFiles, storeFiles } from './claims-files';
import { inChunks } from './petty-cash-store';
import { splitBillsOf } from './request-bills';
import { needsRenoReview } from './sub-departments';
import { snapshotOf } from './request-revision-pos';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
const now = (): string => new Date().toISOString();
export const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };

export type RevisionStatus = 'REVIEW' | 'FINANCE' | 'RETURNED' | 'WITHDRAWN' | 'ACCEPTED';
export type RevisionKind = 'QUOTATION' | 'INVOICE';
export const kindWord = (k: RevisionKind): string => (k === 'INVOICE' ? 'invoice' : 'quotation');
/** What was read on one paper (request-revision-read.ts); `files` are the papers it was read from. */
export type PaperRead = { files: string[]; vendorName: string | null; number: string | null; date: string | null; totalSen: number | null; lines: Array<{ description: string; amountSen: number }> };
export type PoLineSnap = { id: string; name: string; code: string | null; qty: number; sen: number };
export type PoSnapshot = Record<string, { totalSen: number; lines: PoLineSnap[] } | undefined>;
export type RevisionRow = {
  id: string; company_id: number; request_id: string; ap_invoice_id: string; revision_no: number; kind: RevisionKind; status: RevisionStatus;
  old_total_sen: number; new_total_sen: number; note: string; reads: { new?: PaperRead; old?: PaperRead } | null; po_ids: string[]; po_snapshot: PoSnapshot;
  po_changes: unknown; no_po_needed: boolean; sent_by: string; sent_by_name: string | null; sent_at: string; reviewed_by: string | null; reviewed_at: string | null;
  decided_by: string | null; decided_at: string | null; reason: string | null; accepted_result: Record<string, unknown> | null;
};
export const REVISION_COLS = 'id, company_id, request_id, ap_invoice_id, revision_no, kind, status, old_total_sen, new_total_sen, note, reads, po_ids, po_snapshot, po_changes, no_po_needed, sent_by, sent_by_name, sent_at, reviewed_by, reviewed_at, decided_by, decided_at, reason, accepted_result';
export const WAITING: ReadonlySet<string> = new Set(['REVIEW', 'FINANCE']);

/** One as the screens show it. */
export const revisionView = (r: RevisionRow) => ({
  id: r.id, requestId: r.request_id, no: r.revision_no, kind: r.kind, status: r.status, oldTotalSen: Number(r.old_total_sen), newTotalSen: Number(r.new_total_sen),
  note: r.note, sentAt: r.sent_at, sentBy: r.sent_by_name, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, decidedBy: r.decided_by, decidedAt: r.decided_at, reason: r.reason,
});
export type RevisionView = ReturnType<typeof revisionView>;

/** Every revision of these requests, oldest first, by request. */
export async function revisionsOf(sb: Db, requestIds: string[]): Promise<Map<string, RevisionRow[]>> {
  const rows = await inChunks<RevisionRow>(requestIds, (part, f, t) => sb.from('payment_request_revisions').select(REVISION_COLS).in('request_id', part).order('id').range(f, t));
  const out = new Map<string, RevisionRow[]>();
  for (const r of rows.sort((a, b) => a.revision_no - b.revision_no)) out.set(r.request_id, [...(out.get(r.request_id) ?? []), r]);
  return out;
}
/** The one waiting on a request, or null. */
export async function waitingRevision(sb: Db, requestId: string): Promise<RevisionRow | null> {
  const { data, error } = await sb.from('payment_request_revisions').select(REVISION_COLS).eq('request_id', requestId).in('status', ['REVIEW', 'FINANCE']).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as RevisionRow | null) ?? null;
}
/** One revision of this company, or null. */
export async function revisionById(sb: Db, companyId: number, id: string): Promise<RevisionRow | null> {
  const { data, error } = await sb.from('payment_request_revisions').select(REVISION_COLS).eq('company_id', companyId).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as RevisionRow | null) ?? null;
}
/** Moves a revision on only while it is still where it was read: true when exactly this call moved it. */
export async function moveRevision(sb: Db, id: string, from: RevisionStatus, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from('payment_request_revisions').update({ ...patch, updated_at: now() }).eq('id', id).eq('status', from).select('id');
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).length > 0;
}

const DEAD = new Set(['REJECTED', 'WITHDRAWN', 'CLOSED', 'RENO_REVIEW']);
type Paper = { id: string; r2_key: string; byte_size: number; created_at: string };
const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
/** The day a paper just sent was already handed in with this request, or null: the same bytes, whatever it is called. */
async function sentBefore(bucket: Ctx, had: readonly Paper[], files: ReadonlyArray<{ bytes: Uint8Array }>): Promise<{ on: string } | null> {
  for (const f of files) {
    for (const p of had.filter((x) => Number(x.byte_size) === f.bytes.byteLength)) {
      const obj = await bucket.get(p.r2_key);
      if (!obj) continue;
      const there = new Uint8Array(await obj.arrayBuffer());
      if (there.length === f.bytes.length && there.every((b, i) => b === f.bytes[i])) return { on: p.created_at };
    }
  }
  return null;
}

export const sendRevisionHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const staff: Staff = c.get('staff');
  const b = (await bodyOf(c)) ?? {};
  const invalid = (message: string) => c.json({ error: 'validation', message }, 422);
  const kind: RevisionKind | null = b.kind === 'INVOICE' || b.kind === 'QUOTATION' ? b.kind : null;
  const newTotal = Number(b.newTotalSen);
  const note = String(b.note ?? '').trim();
  if (!kind) return invalid('Say what the supplier sent: a revised quotation or an invoice.');
  if (!Number.isSafeInteger(newTotal) || newTotal <= 0) return invalid('Enter the new total, for example 12000.');
  if (!note || note.length > 200) return invalid('Say what changed (up to 200 characters).');

  const { data: q, error: qErr } = await sb.from('payment_requests').select('id, request_no, status, ap_invoice_id, parent_request_id, purchase_order_id, source_key, supplier_id')
    .eq('company_id', co.companyId).eq('id', c.req.param('id')).eq('requester_user_id', staff.userId).maybeSingle();
  if (qErr) return c.json({ error: 'load_failed', message: 'The request did not load. Try again.' }, 500);
  const r = q as { id: string; request_no: string; status: string; ap_invoice_id: string | null; parent_request_id: string | null; purchase_order_id: string | null; source_key: string | null; supplier_id: string | null } | null;
  if (!r) return c.json({ error: 'not_found', message: 'That request was not found.' }, 404);
  if (r.parent_request_id) return c.json({ error: 'on_the_deposit', message: 'This request asks for a balance. Send the revised document on the deposit request it belongs to.' }, 409);
  if (DEAD.has(r.status) || String(r.source_key ?? '').startsWith('utility:')) return c.json({ error: 'not_open', message: `${r.request_no} takes no revised document.` }, 409);
  if (!r.ap_invoice_id) return c.json({ error: 'no_bill', message: 'Finance has not made the AP invoice for this request yet. Use Edit on the request instead.' }, 409);
  /* Split into two bills: the one the person says; finance may change it. */
  const parts = (await splitBillsOf(sb, [r.id])).get(r.id) ?? [];
  const billId = parts.some((p) => p.id === b.apInvoiceId) ? String(b.apInvoiceId) : r.ap_invoice_id;
  const { data: bd } = await sb.from('ap_invoices').select('id, invoice_number, status, provisional, total_sen').eq('company_id', co.companyId).eq('id', billId).maybeSingle();
  const bill = bd as { id: string; invoice_number: string; status: string; provisional: boolean | null; total_sen: number } | null;
  if (!bill || bill.status === 'CANCELLED') return c.json({ error: 'no_bill', message: 'The AP invoice of this request was cancelled. Ask finance to make it again first.' }, 409);
  const oldTotal = Number(bill.total_sen);
  if (kind === 'QUOTATION' && bill.provisional !== true) return invalid('Finance already has the invoice for this request. Send the revised invoice.');
  if (newTotal === oldTotal) {
    return invalid(kind === 'INVOICE' && bill.provisional === true
      ? 'The total has not changed. Send this invoice as the formal invoice, under Invoice owed.'
      : `The total is still ${fmtSen(oldTotal)}, so there is nothing to change.`);
  }
  if (await waitingRevision(sb, r.id)) return c.json({ error: 'revision_waiting', message: 'A revised document is already waiting on this request.' }, 409);

  const bucket = c.env?.SLIPS;
  if (!bucket) return c.json({ error: 'not_configured', message: 'File storage is not set up yet.' }, 501);
  const decoded = decodeFiles(b.files, 'the revised quotation or invoice');
  if (!decoded.ok) return c.json({ error: decoded.error, message: decoded.message }, decoded.status);
  const { data: hadFiles, error: fErr } = await sb.from('payment_request_files').select('id, r2_key, byte_size, created_at').eq('request_id', r.id);
  if (fErr) return c.json({ error: 'load_failed', message: 'The papers did not load. Try again.' }, 500);
  const before = await sentBefore(bucket, (hadFiles ?? []) as Paper[], decoded.files);
  if (before) return invalid(`This is the same file you sent on ${day(before.on)}. Attach the revised one.`);

  const { data: lines } = await sb.from('payment_request_lines').select('sub_department_id, project_id').eq('request_id', r.id);
  const reqLines = (lines ?? []) as Array<{ sub_department_id: string | null; project_id: number | null }>;
  const review = await needsRenoReview(sb, co.companyId, reqLines);
  const poIds = r.purchase_order_id ? [r.purchase_order_id] : [];
  const past = (await revisionsOf(sb, [r.id])).get(r.id) ?? [];
  /* A PO the reviewer added last time is still this job's. */
  for (const id of past.filter((p) => p.status === 'ACCEPTED' || p.status === 'RETURNED').flatMap((p) => p.po_ids)) if (!poIds.includes(id)) poIds.push(id);
  const snapshot = await snapshotOf(sb, co.companyId, { poIds, supplierId: r.supplier_id, projectIds: reqLines.map((l) => l.project_id).filter((p): p is number => p != null) });

  let stored: Awaited<ReturnType<typeof storeFiles>> = [];
  try { stored = await storeFiles(bucket, `payment-requests/${co.companyId}/${r.id}`, decoded.files); } catch {
    return c.json({ error: 'upload_failed', message: 'The files could not be saved. Try again.' }, 502);
  }
  const id = crypto.randomUUID();
  const ins = await sb.from('payment_request_revisions').insert({
    id, company_id: co.companyId, request_id: r.id, ap_invoice_id: bill.id, revision_no: past.reduce((n, p) => Math.max(n, p.revision_no), 0) + 1, kind,
    status: review ? 'REVIEW' : 'FINANCE', old_total_sen: oldTotal, new_total_sen: newTotal, note, po_ids: poIds, po_snapshot: snapshot, no_po_needed: false,
    sent_by: staff.userId, sent_by_name: staff.name, sent_at: now(),
  });
  if (ins.error) {
    await removeFiles(bucket, stored.map((s) => s.r2_key));
    return /duplicate key|23505/i.test(`${ins.error.code} ${ins.error.message}`)
      ? c.json({ error: 'revision_waiting', message: 'A revised document is already waiting on this request.' }, 409)
      : c.json({ error: 'save_failed', message: 'The revised document could not be saved. Try again.' }, 500);
  }
  const files = await sb.from('payment_request_files').insert(stored.map((s) => ({ ...s, request_id: r.id, revision_id: id })));
  if (files.error) {
    await sb.from('payment_request_revisions').delete().eq('id', id);
    await removeFiles(bucket, stored.map((s) => s.r2_key));
    return c.json({ error: 'save_failed', message: 'The files could not be saved. Try again.' }, 500);
  }
  return c.json({ id, requestId: r.id, requestNo: r.request_no, amountSen: newTotal, review }, 201);
};

export const withdrawRevisionHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const staff: Staff = c.get('staff');
  const { data: r } = await sb.from('payment_requests').select('id, request_no').eq('company_id', co.companyId).eq('id', c.req.param('id')).eq('requester_user_id', staff.userId).maybeSingle();
  if (!r) return c.json({ error: 'not_found', message: 'That request was not found.' }, 404);
  const rev = await waitingRevision(sb, (r as { id: string }).id);
  if (!rev) return c.json({ error: 'none_waiting', message: 'No revised document is waiting on this request.' }, 409);
  const moved = rev.status === 'REVIEW' && await moveRevision(sb, rev.id, 'REVIEW', { status: 'WITHDRAWN', decided_by: staff.name, decided_at: now() });
  if (!moved) return c.json({ error: 'with_finance', message: 'It is already with finance. Ask finance to send it back.' }, 409);
  return c.json({ ok: true });
};

export function revisionRoutes(r: { post: (p: string, h: (c: Ctx) => Promise<Response>) => unknown }) {
  r.post('/requests/:id/revision', sendRevisionHandler);
  r.post('/requests/:id/revision/withdraw', withdrawRevisionHandler);
}
