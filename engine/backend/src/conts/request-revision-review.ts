// Conts only (not part of Houzs's code): the reviewer's side of a revised quotation or invoice (request-revisions.ts):
// the PO is put right on the Purchase orders page, then the document goes to finance. Mounted on the forwarded router only:
// Property OS decides who may review (functions/api/claims/[[path]].ts), as for the renovation review.
//   GET  /revisions                      those waiting for the reviewer, oldest first
//   GET  /revisions/:id                  one: what changed, its papers and its POs, with what was changed on them
//   GET  /revisions/:id/files/:fileId    one of its papers, or of the document it replaces
//   POST /revisions/:id/read             read both papers (request-revision-read.ts)
//   POST /revisions/:id/po               { purchaseOrderId } this PO is for the job too
//   POST /revisions/:id/send             { noPoNeeded? } -> FINANCE, once the POs agree
//   POST /revisions/:id/reject           { reason } -> RETURNED
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { fmtSen } from '../scm/shared/format';
import { fileResponse } from './claims-files';
import { allRows, inChunks } from './petty-cash-store';
import { lineRows, papersOf, readRevision, type RevisionPaper } from './request-revision-read';
import { posOfRevision, type RevisionPos } from './request-revision-pos';
import { REVISION_COLS, bodyOf, kindWord, moveRevision, revisionById, revisionView, revisionsOf, type RevisionRow } from './request-revisions';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
const now = (): string => new Date().toISOString();
const GONE = { error: 'not_waiting', message: 'That revised document is no longer waiting for review.' };

export type RevisionBill = { id: string; invoice_number: string; status: string; provisional: boolean | null; total_sen: number; paid_sen: number | null; supplier_invoice_ref: string | null };
export const REVISION_BILL = 'id, invoice_number, status, provisional, total_sen, paid_sen, supplier_invoice_ref';
type Req = { id: string; request_no: string; payee_name: string; requester_user_id: string };
export type RevisionLoaded = { rev: RevisionRow; request: Req; bill: RevisionBill; before: RevisionRow | null };

/** One revision with its request, its bill and the document it replaces; null when it is not there. */
export async function loadRevision(sb: Db, companyId: number, id: string): Promise<RevisionLoaded | null> {
  const rev = await revisionById(sb, companyId, id);
  if (!rev) return null;
  const [{ data: q }, { data: b }, all] = await Promise.all([
    sb.from('payment_requests').select('id, request_no, payee_name, requester_user_id').eq('company_id', companyId).eq('id', rev.request_id).maybeSingle(),
    sb.from('ap_invoices').select(REVISION_BILL).eq('company_id', companyId).eq('id', rev.ap_invoice_id).maybeSingle(),
    revisionsOf(sb, [rev.request_id]),
  ]);
  if (!q || !b) return null;
  const before = (all.get(rev.request_id) ?? []).filter((r) => r.status === 'ACCEPTED' && r.ap_invoice_id === rev.ap_invoice_id && r.revision_no < rev.revision_no).pop() ?? null;
  return { rev, request: q as Req, bill: b as RevisionBill, before };
}

const fileView = (f: RevisionPaper) => ({ id: f.id, fileName: f.file_name, mime: f.mime });
/** One revision as the reviewer and finance open it. */
export async function revisionDetail(sb: Db, companyId: number, x: RevisionLoaded) {
  const oldTotal = x.rev.status === 'ACCEPTED' ? Number(x.rev.old_total_sen) : Number(x.bill.total_sen);
  const [papers, { data: lines, error }, pos, projects] = await Promise.all([
    papersOf(sb, x.rev, x.before, x.bill.provisional !== true),
    sb.from('ap_invoice_lines').select('description, debit_account_code, amount_sen, line_no, project_id').eq('company_id', companyId).eq('invoice_id', x.bill.id).order('line_no'),
    posOfRevision(sb, companyId, x.rev, oldTotal), projectNamesOf(sb, companyId, [x.rev.request_id]),
  ]);
  if (error) throw new Error(error.message);
  const booked = (lines ?? []) as Array<{ description: string | null; debit_account_code: string; amount_sen: number; project_id: number | null }>;
  return {
    ...revisionView(x.rev), requestNo: x.request.request_no, supplierName: x.request.payee_name, project: projects.get(x.rev.request_id) ?? '',
    /* What stands now: the bill may have been edited since the document was sent. */
    oldTotalSen: oldTotal, oldKind: x.bill.provisional === true ? 'QUOTATION' as const : 'INVOICE' as const,
    bill: { id: x.bill.id, invoiceNumber: x.bill.invoice_number, status: x.bill.status, provisional: x.bill.provisional === true, totalSen: Number(x.bill.total_sen), paidSen: Number(x.bill.paid_sen ?? 0) },
    oldFiles: papers.old.map(fileView), newFiles: papers.now.map(fileView),
    read: x.rev.reads?.new ? { vendorName: x.rev.reads.new.vendorName, number: x.rev.reads.new.number, date: x.rev.reads.new.date, totalSen: x.rev.reads.new.totalSen } : null,
    lines: lineRows(x.rev.reads, booked, oldTotal), pos, noPoNeeded: x.rev.no_po_needed, poChanges: x.rev.po_changes ?? null,
    projectIds: [...new Set(booked.map((l) => l.project_id))],
  };
}

/** Each request's project names, for the lists. */
export async function projectNamesOf(sb: Db, companyId: number, requestIds: string[]): Promise<Map<string, string>> {
  const ls = await inChunks<{ request_id: string; project_id: number | null }>(requestIds, (part, f, t) => sb.from('payment_request_lines').select('id, request_id, project_id').in('request_id', part).order('id').range(f, t));
  const ids = [...new Set(ls.map((l) => l.project_id).filter((p): p is number => p != null))];
  const { data } = ids.length ? await sb.schema('public').from('projects').select('id, code, name').eq('company_id', companyId).in('id', ids) : { data: [] };
  const name = new Map(((data ?? []) as Array<{ id: number; code: string | null; name: string | null }>).map((p) => [Number(p.id), [p.code, p.name].filter(Boolean).join(' ')]));
  const out = new Map<string, string>();
  for (const id of new Set(ls.map((l) => l.request_id))) {
    out.set(id, [...new Set(ls.filter((l) => l.request_id === id && l.project_id != null).map((l) => name.get(Number(l.project_id)) ?? ''))].filter(Boolean).join(', '));
  }
  return out;
}

export const failed = (c: Ctx, e: unknown): Response => {
  // eslint-disable-next-line no-console
  console.error('[revision]', e instanceof Error ? e.message : e);
  return c.json({ error: 'load_failed', message: 'The revised document did not load. Try again.' }, 500);
};

const listHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  try {
    const rows = (await allRows<RevisionRow>((f, t) => sb.from('payment_request_revisions').select(REVISION_COLS).eq('company_id', co.companyId).eq('status', 'REVIEW').order('id').range(f, t)))
      .sort((a, b) => a.sent_at.localeCompare(b.sent_at));
    const ids = rows.map((r) => r.request_id);
    const [reqs, projects] = await Promise.all([
      inChunks<Req>(ids, (part, f, t) => sb.from('payment_requests').select('id, request_no, payee_name, requester_user_id').in('id', part).order('id').range(f, t)),
      projectNamesOf(sb, co.companyId, ids),
    ]);
    const revisions = await Promise.all(rows.map(async (r) => {
      const q = reqs.find((x) => x.id === r.request_id);
      const { linked, gate } = await posOfRevision(sb, co.companyId, r, Number(r.old_total_sen));
      return { ...revisionView(r), requestNo: q?.request_no ?? '', supplierName: q?.payee_name ?? '', project: projects.get(r.request_id) ?? '', gate,
        pos: linked.map((p) => ({ id: p.id, poNumber: p.poNumber, totalSen: p.totalSen, wasTotalSen: p.wasTotalSen, received: p.received, isNew: p.isNew, edited: p.changes.length > 0 })) };
    }));
    return c.json({ revisions });
  } catch (e) { return failed(c, e); }
};

/** The one waiting for the reviewer, or the refusal. */
async function inReview(c: Ctx): Promise<(RevisionLoaded & { sb: Db; companyId: number }) | Response> {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const x = await loadRevision(sb, co.companyId, String(c.req.param('id')));
  if (!x || x.rev.status !== 'REVIEW') return c.json(GONE, 409);
  return { ...x, sb, companyId: co.companyId };
}
/** Every step below on the one waiting, a failed read answered as such. */
const step = (run: (c: Ctx, x: RevisionLoaded & { sb: Db; companyId: number }) => Promise<Response>) => async (c: Ctx): Promise<Response> => {
  try {
    const x = await inReview(c);
    return x instanceof Response ? x : await run(c, x);
  } catch (e) { return failed(c, e); }
};

const detailHandler = step(async (c, x) => c.json({ revision: await revisionDetail(x.sb, x.companyId, x) }));

/** A paper of this revision, or of the document it replaces. */
export async function sendRevisionPaper(c: Ctx, sb: Db, x: RevisionLoaded): Promise<Response> {
  const papers = await papersOf(sb, x.rev, x.before, x.bill.provisional !== true);
  const file = [...papers.now, ...papers.old].find((f) => f.id === c.req.param('fileId'));
  const stored = file ? await c.env?.SLIPS?.get(file.r2_key) : null;
  if (!file || !stored) return c.json({ error: 'not_found', message: 'That paper was not found.' }, 404);
  return fileResponse(stored, file.file_name, file.mime);
}
const fileHandler = step((c, x) => sendRevisionPaper(c, x.sb, x));

export async function readAndShow(c: Ctx, sb: Db, companyId: number, x: RevisionLoaded): Promise<Response> {
  const got = await readRevision(c, sb, x.rev, x.before, x.bill.provisional !== true);
  if (!got.ok) return c.json({ error: 'not_read', message: got.message }, got.status);
  return c.json({ revision: await revisionDetail(sb, companyId, { ...x, rev: { ...x.rev, reads: got.reads } }) });
}
const readHandler = step((c, x) => readAndShow(c, x.sb, x.companyId, x));

const poHandler = step(async (c, x) => {
  const id = String((await bodyOf(c))?.purchaseOrderId ?? '');
  const { suggested } = await posOfRevision(x.sb, x.companyId, x.rev, Number(x.bill.total_sen));
  if (!suggested.some((p) => p.id === id)) return c.json({ error: 'not_this_job', message: 'That purchase order is not for this supplier and project.' }, 409);
  if (!await moveRevision(x.sb, x.rev.id, 'REVIEW', { po_ids: [...(x.rev.po_ids), id] })) return c.json(GONE, 409);
  /* The request named no PO: it does now, so finance sees which one it pays. */
  await x.sb.from('payment_requests').update({ purchase_order_id: id, updated_at: now() }).eq('id', x.rev.request_id).is('purchase_order_id', null);
  const fresh = await loadRevision(x.sb, x.companyId, x.rev.id);
  return c.json({ revision: fresh ? await revisionDetail(x.sb, x.companyId, fresh) : null });
});

/** What was changed on the POs, as it stood when the document was sent on: a later edit does not rewrite it. */
const changesOf = (pos: RevisionPos) => pos.linked.filter((p) => p.isNew || p.changes.length > 0 || (p.wasTotalSen !== null && p.wasTotalSen !== p.totalSen))
  .map((p) => ({ poId: p.id, poNumber: p.poNumber, isNew: p.isNew, wasTotalSen: p.wasTotalSen, totalSen: p.totalSen, changes: p.isNew ? p.lines.map((l) => ({ name: l.name, beforeSen: 0, nowSen: l.sen })) : p.changes }));

const sendHandler = step(async (c, x) => {
  const noPo = (await bodyOf(c))?.noPoNeeded === true;
  const reviewer: Staff = c.get('staff');
  if (x.bill.status === 'CANCELLED') return c.json({ error: 'bill_cancelled', message: `${x.bill.invoice_number} was cancelled. Send this back to the requester.` }, 409);
  const pos = await posOfRevision(x.sb, x.companyId, x.rev, Number(x.bill.total_sen));
  if (!noPo && pos.gate.state === 'OFF') {
    const { totalSen, gapSen } = pos.gate, doc = `the revised ${kindWord(x.rev.kind)}`;
    return c.json({ error: 'po_differs', message: pos.linked.length === 0
      ? 'There is no purchase order for this job yet. Issue one in Purchase orders, or tick that none is needed.'
      : `The purchase order is ${fmtSen(totalSen)}, ${fmtSen(Math.abs(gapSen))} ${gapSen > 0 ? 'less' : 'more'} than ${doc} needs. Change it in Purchase orders, or tick that no change is needed.` }, 409);
  }
  const moved = await moveRevision(x.sb, x.rev.id, 'REVIEW', { status: 'FINANCE', no_po_needed: noPo, po_changes: changesOf(pos), reviewed_by: reviewer.name, reviewed_at: now() });
  return moved ? c.json({ id: x.rev.id, requestNo: x.request.request_no }) : c.json(GONE, 409);
});

/** Sent back to the requester, by the reviewer or by finance. */
export async function returnRevision(c: Ctx, sb: Db, x: RevisionLoaded, from: 'REVIEW' | 'FINANCE', by: string): Promise<Response> {
  const reason = String((await bodyOf(c))?.reason ?? '').trim();
  if (!reason || reason.length > 500) return c.json({ error: 'validation', message: 'Say why, so the requester knows (up to 500 characters).' }, 422);
  const moved = await moveRevision(sb, x.rev.id, from, { status: 'RETURNED', reason, decided_by: by, decided_at: now() });
  return moved ? c.json({ id: x.rev.id, requestNo: x.request.request_no }) : c.json(GONE, 409);
}
const rejectHandler = step((c, x) => returnRevision(c, x.sb, x, 'REVIEW', (c.get('staff') as Staff).name));

export function revisionReviewRoutes(r: { get: (p: string, h: (c: Ctx) => Promise<Response>) => unknown; post: (p: string, h: (c: Ctx) => Promise<Response>) => unknown }) {
  r.get('/revisions', listHandler);
  r.get('/revisions/:id', detailHandler);
  r.get('/revisions/:id/files/:fileId', fileHandler);
  r.post('/revisions/:id/read', readHandler);
  r.post('/revisions/:id/po', poHandler);
  r.post('/revisions/:id/send', sendHandler);
  r.post('/revisions/:id/reject', rejectHandler);
}
