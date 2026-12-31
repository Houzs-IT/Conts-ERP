// Conts only (not part of Houzs's code): a formal invoice owed on a payment request, a claim or a petty cash receipt, as
// formal-invoice.ts keeps it (chew, 18 Dec 2026: finance marks it; the person sees it on a tab of My claims and sends it
// there; finance then sees it came).
//   Staff (the claims router, limited to the caller):
//     GET  /formal-invoices                   my requests and receipts whose formal invoice is owed, or sent and waiting
//                                             for finance; every month
//     POST /requests/:id/formal-invoice       { files } send it: the files join the request's, flagged
//     POST /receipts/:id/formal-invoice       { files } the same for a claim or petty cash receipt
//   Finance (under /accounting; marking needs Ledger edit):
//     GET  /accounting/formal-invoices                         every one owed, or sent and waiting: the Formal invoices
//                                                              tab of Payment requests
//     POST /accounting/payment-requests/:id/formal-invoice     { action: 'owed' | 'checked' | 'clear', note? }
//     POST /accounting/petty-cash/receipts/:id/formal-invoice  { action, note? }
//          owed: mark it owed, with what is wanted (again, after one sent was not it); checked: accept it; clear: take
//          back a mark nobody has answered yet
// Every change is compare-and-set on the state it read, so the person sending and finance deciding at the same moment
// cannot both win. An AP invoice's quotation replaced by its formal invoice accepts it on the requests it pays
// (formal-invoice.ts formalInvoiceBookedBestEffort, from ap-invoices.ts).
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { decodeFiles, removeFiles, storeFiles } from './claims-files';
import { withTargetLabels } from './claims-lines';
import { EDIT_KEY, lastFour } from './petty-cash-routes';
import { REQ_COLS, views, type ReqRow } from './payment-request-routes';
import { RECEIPT_COLS, allRows, departmentNames, filesOf, inChunks, linesAndPos, receiptView, staffNames, type ReceiptRow } from './petty-cash-store';
import {
  DEAD_RECEIPT, DEAD_REQUEST, OFFICIAL_DOC_COLS, formalInvoiceOpen, markedFormalInvoice, noteOf, requestFormalInvoice,
  type FormalInvoice, type OfficialDoc, type OfficialDocRow,
} from './formal-invoice';
import { keptReads } from './formal-invoice-check';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
type Kind = 'request' | 'receipt';
const now = () => new Date().toISOString();
const who = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown').slice(0, 200);
const forbid = (c: Ctx) => c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };
const OPEN_STATES = ['OWED', 'RECEIVED'];

/** One request or receipt, as this needs it. */
type Item = OfficialDocRow & { id: string; no: string; status: string; owner: string; ap_invoice_id?: string | null };
const TABLE: Record<Kind, { table: string; cols: string; no: string; owner: string; files: string; fileKey: string; prefix: string }> = {
  request: { table: 'payment_requests', cols: `id, request_no, status, requester_user_id, ap_invoice_id, ${OFFICIAL_DOC_COLS}`, no: 'request_no', owner: 'requester_user_id', files: 'payment_request_files', fileKey: 'request_id', prefix: 'payment-requests' },
  receipt: { table: 'staff_receipts', cols: `id, receipt_no, status, submitter_user_id, ${OFFICIAL_DOC_COLS}`, no: 'receipt_no', owner: 'submitter_user_id', files: 'staff_receipt_files', fileKey: 'receipt_id', prefix: 'claims' },
};

async function loadItem(sb: Db, companyId: number, kind: Kind, id: string, ownerId?: string): Promise<Item | null> {
  const t = TABLE[kind];
  let q = sb.from(t.table).select(t.cols).eq('company_id', companyId).eq('id', id);
  if (ownerId) q = q.eq(t.owner, ownerId);
  const { data } = await q.maybeSingle();
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return { ...(row as OfficialDocRow), id: String(row.id), no: String(row[t.no] ?? ''), status: String(row.status ?? ''), owner: String(row[t.owner] ?? ''),
    ap_invoice_id: (row.ap_invoice_id as string | null | undefined) ?? null };
}

/** Where it stands now: its mark; for a request, else owed on its quotation (formal-invoice.ts). */
async function currentOf(sb: Db, kind: Kind, it: Item): Promise<{ now: FormalInvoice | null; bill: string | null }> {
  if (kind === 'receipt') return { now: markedFormalInvoice(it), bill: null };
  const [{ data: bill }, { data: kids }] = await Promise.all([
    it.ap_invoice_id ? sb.from('ap_invoices').select('id, invoice_number, status, provisional, payment_request_id').eq('id', it.ap_invoice_id).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('payment_requests').select('id, owes_formal_invoice').eq('parent_request_id', it.id),
  ]);
  const b = bill as { invoice_number: string; status: string; provisional: boolean | null; payment_request_id: string | null } | null;
  const live = b && b.status !== 'CANCELLED' ? b : null;
  const paper = ((kids ?? []) as Array<{ owes_formal_invoice: boolean | null }>).some(k => k.owes_formal_invoice === false);
  return { now: requestFormalInvoice(it, live, paper), bill: live?.invoice_number ?? null };
}

/** Write the new state only if it is still what was read: true when exactly this call changed it. */
async function setState(sb: Db, kind: Kind, it: Item, patch: Record<string, unknown>): Promise<boolean> {
  let q = sb.from(TABLE[kind].table).update({ ...patch, updated_at: now() }).eq('id', it.id);
  q = it.official_doc ? q.eq('official_doc', it.official_doc) : q.is('official_doc', null);
  const { data, error } = await q.select('id').maybeSingle();
  return !error && data != null;
}

const deadMessage = (kind: Kind, it: Item) => `${it.no} is ${it.status.toLowerCase()}: no formal invoice is owed on it.`;
const changed = (c: Ctx, it: Item) => c.json({ error: 'changed', message: `${it.no} was changed a moment ago. Open it again.` }, 409);

/** Requests whose formal invoice may be open — marked owed or sent, or paid through a quotation paid in full made from
 *  them — newest first; a requester's own when given. views() then says where each stands. */
async function openRequestRows(sb: Db, companyId: number, requester?: string): Promise<ReqRow[]> {
  const theirs = (q: any) => (requester ? q.eq('requester_user_id', requester) : q);
  const [marked, quotes] = await Promise.all([
    allRows<ReqRow>((f, t) => theirs(sb.from('payment_requests').select(REQ_COLS).eq('company_id', companyId).in('official_doc', OPEN_STATES)).order('id').range(f, t)),
    allRows<{ id: string; payment_request_id: string }>((f, t) => sb.from('ap_invoices').select('id, payment_request_id').eq('company_id', companyId)
      .eq('status', 'PAID').eq('provisional', true).not('payment_request_id', 'is', null).order('id').range(f, t)),
  ]);
  const have = new Set(marked.map(r => r.id));
  const more = await inChunks<ReqRow>([...new Set(quotes.map(q => q.payment_request_id))].filter(id => !have.has(id)),
    (part, f, t) => theirs(sb.from('payment_requests').select(REQ_COLS).eq('company_id', companyId).in('id', part)).order('id').range(f, t));
  return [...marked, ...more].filter(r => !DEAD_REQUEST.has(r.status)).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Receipts (claims and petty cash) marked owed or sent, newest first; a person's own when given. */
async function openReceiptRows(sb: Db, companyId: number, submitter?: string): Promise<ReceiptRow[]> {
  const rows = await allRows<ReceiptRow>((f, t) => {
    let q = sb.from('staff_receipts').select(RECEIPT_COLS).eq('company_id', companyId).in('official_doc', OPEN_STATES);
    if (submitter) q = q.eq('submitter_user_id', submitter);
    return q.order('id').range(f, t);
  });
  return rows.filter(r => !DEAD_RECEIPT.has(r.status))
    .sort((a, b) => String(b.spend_date).localeCompare(String(a.spend_date)) || b.receipt_no.localeCompare(a.receipt_no));
}

/** Both, as the screens show them; a receipt's account by its last four digits for the person themselves. The requests
 *  and the receipts share nothing, so each is read and put together beside the other. */
async function openItems(sb: Db, companyId: number, owner?: string) {
  const readRequests = async () => {
    const rows = await openRequestRows(sb, companyId, owner);
    return (await withTargetLabels(sb, companyId, await views(sb, companyId, rows))).filter(v => formalInvoiceOpen(v.formalInvoice));
  };
  const readReceipts = async () => {
    const rows = await openReceiptRows(sb, companyId, owner);
    const [{ lines, pos }, files, names, floats] = await Promise.all([
      linesAndPos(sb, rows), filesOf(sb, rows.map(r => r.id)), staffNames(sb), floatDepartments(sb, rows.flatMap(r => (r.float_id ? [r.float_id] : []))),
    ]);
    return withTargetLabels(sb, companyId, rows.map(r => {
      const v = receiptView(r, lines.get(r.id) ?? [], files.get(r.id) ?? [], names, pos);
      return { ...v, floatName: r.float_id ? floats.get(r.float_id) ?? 'Petty cash' : null,
        bank: owner && v.bank ? { ...v.bank, accountNo: lastFour(v.bank.accountNo) } : v.bank };
    }));
  };
  const [requests, receipts] = await Promise.all([readRequests(), readReceipts()]);
  return { requests, receipts };
}

/** The department each petty cash float is for, by float. */
async function floatDepartments(sb: Db, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const [fl, depts] = await Promise.all([
    inChunks<{ id: string; department_id: string | null }>([...new Set(ids)], (part, f, t) => sb.from('petty_cash_floats').select('id, department_id').in('id', part).order('id').range(f, t)),
    departmentNames(sb),
  ]);
  for (const x of fl) out.set(x.id, (x.department_id && depts.get(String(x.department_id))) || 'Petty cash');
  return out;
}

/* ── Finance ─────────────────────────────────────────────────────────── */

/** GET /accounting/formal-invoices — every request, claim and petty cash receipt whose formal invoice is owed, or sent
 *  and waiting for finance to accept it. */
export const financeFormalInvoicesHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { requests, receipts } = await openItems(sb, co.companyId);
  /* What was read on an invoice sent for a quotation, for the Check button (formal-invoice-check.ts). */
  const reads = await keptReads(sb, requests.filter(r => r.formalInvoice?.state === 'RECEIVED' && r.apInvoice?.provisional).map(r => r.id));
  return c.json({ requests: requests.map(r => ({ ...r, formalRead: reads.get(r.id) ?? null })), receipts });
};

/** POST /accounting/payment-requests/:id/formal-invoice and /accounting/petty-cash/receipts/:id/formal-invoice
 *  { action, note? } (Ledger edit). */
const financeHandler = (kind: Kind) => async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = (await bodyOf(c)) ?? {};
  const action = String(b.action ?? '');
  if (action !== 'owed' && action !== 'checked' && action !== 'clear') return c.json({ error: 'validation', message: 'Say what to do: owed, checked or clear.' }, 422);
  const sb = c.get('supabase');
  const it = await loadItem(sb, co.companyId, kind, String(c.req.param('id')));
  if (!it) return c.json({ error: 'not_found' }, 404);
  if ((kind === 'request' ? DEAD_REQUEST : DEAD_RECEIPT).has(it.status)) return c.json({ error: 'not_open', message: deadMessage(kind, it) }, 409);
  const { now: cur, bill } = await currentOf(sb, kind, it);
  const by = who(c), at = now();
  let next: FormalInvoice | null;
  let patch: Record<string, unknown>;
  if (action === 'owed') {
    /* Asked for, or asked again when what was sent is not it: the note says what is wanted. */
    const note = noteOf(b.note);
    patch = { official_doc: 'OWED', official_doc_note: note, official_doc_at: at, official_doc_by: by };
    next = { state: 'OWED', note, at, by, auto: false };
  } else if (action === 'checked') {
    if (!cur) return c.json({ error: 'not_owed', message: `No formal invoice is owed on ${it.no}.` }, 409);
    if (cur.state === 'CHECKED') return c.json({ ok: true, formalInvoice: cur });
    patch = { official_doc: 'CHECKED', official_doc_at: at, official_doc_by: by };
    next = { state: 'CHECKED', note: cur.note, at, by, auto: false };
  } else {
    if (cur?.auto) {
      return c.json({ error: 'on_quotation', message: `${it.no} owes it because its AP invoice${bill ? ` ${bill}` : ''} is still a quotation, paid in full: replace the quotation with the formal invoice, or mark it received.` }, 409);
    }
    if (!cur || cur.state !== 'OWED') {
      return c.json({ error: 'not_owed', message: cur ? `${it.no}'s formal invoice was already ${cur.state === 'RECEIVED' ? 'sent' : 'accepted'}: mark it received, or ask for it again.` : `No formal invoice is owed on ${it.no}.` }, 409);
    }
    patch = { official_doc: null, official_doc_note: null, official_doc_at: at, official_doc_by: by };
    next = null;
  }
  if (!(await setState(sb, kind, it, patch))) return changed(c, it);
  /* Asked for again: what was sent is not it, so only what comes next counts as the formal invoice. */
  if (action === 'owed') await sb.from(TABLE[kind].files).update({ official_doc: false }).eq(TABLE[kind].fileKey, it.id).eq('official_doc', true);
  return c.json({ ok: true, formalInvoice: next });
};
export const requestFormalInvoiceHandler = financeHandler('request');
export const receiptFormalInvoiceHandler = financeHandler('receipt');

/* ── Staff ───────────────────────────────────────────────────────────── */

/** GET /formal-invoices — mine still owed, or sent and waiting for finance: the My claims tab. Every month. */
export const myFormalInvoicesHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  return c.json(await openItems(c.get('supabase'), co.companyId, (c.get('staff') as Staff).userId));
};

/** POST /requests/:id/formal-invoice and /receipts/:id/formal-invoice { files } — the person sends the formal invoice
 *  finance asked for, or the one owed on a quotation: stored with the request's or receipt's own files and flagged, and
 *  it waits for finance as RECEIVED. Sending again before finance decides adds to it. */
const sendHandler = (kind: Kind) => async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const staff = c.get('staff') as Staff;
  const sb = c.get('supabase');
  const bucket = c.env?.SLIPS;
  if (!bucket) return c.json({ error: 'not_configured', message: 'File storage is not set up yet.' }, 501);
  const b = await bodyOf(c);
  if (!b) return c.json({ error: 'invalid_json' }, 400);
  const decoded = decodeFiles(b.files, 'the formal invoice');
  if (!decoded.ok) return c.json({ error: decoded.error, message: decoded.message }, decoded.status);
  const it = await loadItem(sb, co.companyId, kind, String(c.req.param('id')), staff.userId);
  if (!it) return c.json({ error: 'not_found' }, 404);
  if ((kind === 'request' ? DEAD_REQUEST : DEAD_RECEIPT).has(it.status)) return c.json({ error: 'not_open', message: deadMessage(kind, it) }, 409);
  const { now: cur } = await currentOf(sb, kind, it);
  if (!cur || cur.state === 'CHECKED') {
    return c.json({ error: 'not_owed', message: cur ? `Finance already has the formal invoice for ${it.no}.` : `Finance has not asked for a formal invoice on ${it.no}.` }, 409);
  }
  const at = now(), by = staff.name.slice(0, 200);
  /* Claimed first, so finance deciding at the same moment either sees it sent or makes this one stop. */
  if (!(await setState(sb, kind, it, { official_doc: 'RECEIVED', official_doc_at: at, official_doc_by: by }))) return changed(c, it);
  const back = async () => {
    await sb.from(TABLE[kind].table).update({ official_doc: it.official_doc ?? null, official_doc_at: it.official_doc_at || null, official_doc_by: it.official_doc_by ?? null })
      .eq('id', it.id).eq('official_doc', 'RECEIVED').eq('official_doc_at', at);
  };
  const t = TABLE[kind];
  let stored: Awaited<ReturnType<typeof storeFiles>> = [];
  try { stored = await storeFiles(bucket, `${t.prefix}/${co.companyId}/${it.id}`, decoded.files); } catch {
    await back();
    return c.json({ error: 'upload_failed', message: 'The files could not be saved. Try again.' }, 502);
  }
  const fr = await sb.from(t.files).insert(stored.map(s => ({ ...s, [t.fileKey]: it.id, official_doc: true })));
  if (fr.error) {
    await removeFiles(bucket, stored.map(s => s.r2_key));
    await back();
    return c.json({ error: 'save_failed', reason: fr.error.message }, 500);
  }
  const next: FormalInvoice = { state: 'RECEIVED' as OfficialDoc, note: cur.note, at, by, auto: false };
  return c.json({ ok: true, formalInvoice: next, files: stored.length });
};
export const sendRequestFormalInvoiceHandler = sendHandler('request');
export const sendReceiptFormalInvoiceHandler = sendHandler('receipt');
