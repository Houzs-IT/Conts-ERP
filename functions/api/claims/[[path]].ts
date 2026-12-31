import { type Env, fail, audit } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { mayReviewRenoClaims } from '../../_lib/access';
import { fileToUpload, forwardClaims } from '../../_lib/claimsForward';

/** /api/claims/* — a member of staff's own receipts, petty cash and payment requests, forwarded to the engine on their
 *  behalf (functions/_lib/claimsForward.ts). Only these paths pass; the engine limits every answer to the person.
 *    GET  me, my-bank, receipts, receipts/:id/files/:fileId, requests, requests/:id/files/:fileId, float, jobs, units,
 *         accounts, projects                                                                  (everyone;
 *         requests are the person's own: a field worker sees what became of a Direct Pay to Supplier)
 *    GET  requests/:id/paid-files, requests/:id/paid-files/:fileId: what finance attached to the person's paid request's
 *         payment vouchers (the bank slip, the receipt; staff, 24 Dec 2026)                    (everyone)
 *    GET  formal-invoices: the person's requests and receipts whose formal invoice finance asked for, or that wait for
 *         finance to accept the one sent (chew, 18 Dec 2026)                                   (everyone)
 *    POST requests/:id/formal-invoice, receipts/:id/formal-invoice (multipart `file`): send it (everyone)
 *    GET  suppliers, purchase-orders, production-orders, payees (who else a claim can be paid to by name)  (office staff)
 *    POST extract, receipts            multipart: `data` (JSON) and `file` (one or more)       (everyone)
 *    POST requests (multipart)                                                                (everyone; a field worker
 *         asks finance to pay a supplier by the name on the bill only: Direct Pay to Supplier, chew 12 Nov 2026)
 *    POST already-booked (JSON): has this bill been booked before? read only, asked before sending (everyone;
 *         engine conts/already-booked.ts, finance 18 Dec 2026)
 *    POST float/top-up-request                                                                (a float's keeper)
 *    POST requests/:id/withdraw                                                               (office staff)
 *    POST receipts/:id/withdraw: deletes the person's own receipt while finance has not checked it   (everyone)
 *    POST requests/:id/resubmit (multipart): a withdrawn or rejected request changed and sent again, the same number
 *         (chew, 13 Nov 2026)                                                                 (office staff)
 *    POST requests/:id/balance (multipart): the rest of a paid deposit's AP invoice, nothing filled in again; the formal
 *         invoice may come with it (chew, 15 Nov 2026)                                         (office staff)
 *    POST requests/:id/revision (multipart), requests/:id/revision/withdraw: the supplier's revised quotation or invoice
 *         on a request already booked, sent or taken back (finance, 31 Dec 2026)               (office staff)
 *    GET  revisions, revisions/:id, revisions/:id/files/:fileId; POST revisions/:id/(read|po|send|reject) (JSON): the
 *         reviewer puts the PO right and sends it to finance                                   (Review renovation claims)
 *    GET  reno-review (requests waiting), reno-review/:id/files/:fileId                       (Review renovation claims)
 *    POST reno-review/:id/send (JSON `{}`, or multipart `data` and `file` when the reviewer changed the request: it goes
 *         on to finance as edited), reno-review/:id/reject (JSON `reason`)                                              (Review renovation claims) */
const GET_ANYONE = /^(me|my-bank|receipts|receipts\/[^/]+\/files\/[^/]+|requests|requests\/[^/]+\/files\/[^/]+|requests\/[^/]+\/paid-files(\/[^/]+)?|float|jobs|units|accounts|projects|sub-departments|formal-invoices)$/;
/** The formal invoice finance asked for, sent by the person (chew, 18 Dec 2026; engine conts/formal-invoice-routes.ts). */
const POST_FORMAL_INVOICE = /^(requests|receipts)\/[^/]+\/formal-invoice$/;
const GET_RENO_REVIEW = /^reno-review(\/[^/]+\/files\/[^/]+)?$/;
const POST_RENO_REVIEW = /^reno-review\/[^/]+\/(send|reject)$/;
/** A supplier's revised quotation or invoice on a request already booked (finance, 31 Dec 2026; engine
 *  conts/request-revisions.ts): the person sends it or takes it back; who reviews renovation claims puts the PO right. */
const GET_REVISION = /^revisions(\/[^/]+(\/files\/[^/]+)?)?$/;
const POST_REVISION = /^revisions\/[^/]+\/(read|po|send|reject)$/;
const GET_OFFICE = /^(suppliers|purchase-orders|production-orders|payees)$/;
const MAX_FILES = 8;
/** A claim for several POs brings a receipt for each (chew, 16 Dec 2026; engine conts/claims-files.ts MAX_CLAIM_FILES). */
const MAX_CLAIM_FILES = 20;
const MAX_BYTES = 25 * 1024 * 1024;

const pathOf = (params: Record<string, string | string[]>) => (Array.isArray(params.path) ? params.path.join('/') : String(params.path ?? ''));

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const path = pathOf(params);
  const field = isFieldRole(session.role);
  const reviewing = GET_RENO_REVIEW.test(path) || GET_REVISION.test(path);
  if (!GET_ANYONE.test(path) && !reviewing && (field || !GET_OFFICE.test(path))) return fail('NOT_FOUND', 'Not found.', 404);
  if (reviewing && (field || !mayReviewRenoClaims(session))) return fail('NOT_FOUND', 'Not found.', 404);
  const search = new URL(request.url).search;
  return forwardClaims(env, session, 'GET', `/${path}${search}`);
};

/** The files and the JSON `data` field of a multipart post. */
async function readForm(request: Request, most = MAX_FILES): Promise<{ data: Record<string, unknown>; files: File[] } | Response> {
  const form = await request.formData().catch(() => null);
  if (!form) return fail('VALIDATION', 'Send the form with its files.', 422);
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(String(form.get('data') ?? '{}')) as Record<string, unknown>; } catch { return fail('VALIDATION', 'The form could not be read.', 422); }
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  if (files.length > most) return fail('VALIDATION', `Up to ${most} files.`, 422);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return fail('VALIDATION', 'The files together must be under 25 MB.', 422);
  return { data, files };
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const path = pathOf(params);
  const field = isFieldRole(session.role);
  const source = field ? 'field_app' : 'web';

  if (POST_RENO_REVIEW.test(path)) {
    if (field || !mayReviewRenoClaims(session)) return fail('NOT_FOUND', 'Not found.', 404);
    const [, requestId = '', step] = path.split('/');
    const sending = step === 'send';
    let payload: Record<string, unknown> = {};
    let edit: { amountSen: unknown; files: number } | null = null;
    if (sending && (request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await readForm(request);
      if (form instanceof Response) return form;
      payload = { ...form.data, files: await Promise.all(form.files.map(fileToUpload)) };
      edit = { amountSen: form.data.amountSen, files: form.files.length };
    } else if (!sending) {
      const body = await request.json<{ reason?: unknown }>().catch(() => null);
      if (!body) return fail('VALIDATION', 'Send a JSON body.', 422);
      payload = { reason: body.reason };
    }
    const res = await forwardClaims(env, session, 'POST', `/${path}`, payload);
    if (res.ok) {
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: sending ? 'claims.reno_review_sent' : 'claims.reno_review_rejected',
        entityTable: 'payment_requests', entityId: requestId, ...(sending ? (edit ? { after: { edited: true, ...edit } } : {}) : { after: { reason: payload.reason } }), source });
    }
    return res;
  }

  if (POST_REVISION.test(path)) {
    if (field || !mayReviewRenoClaims(session)) return fail('NOT_FOUND', 'Not found.', 404);
    const [, revisionId = '', step] = path.split('/');
    const body = await request.json<{ reason?: unknown; purchaseOrderId?: unknown; noPoNeeded?: unknown }>().catch(() => null);
    if (!body) return fail('VALIDATION', 'Send a JSON body.', 422);
    const payload = step === 'reject' ? { reason: body.reason } : step === 'po' ? { purchaseOrderId: body.purchaseOrderId } : step === 'send' ? { noPoNeeded: body.noPoNeeded === true } : {};
    const res = await forwardClaims(env, session, 'POST', `/${path}`, payload);
    if (res.ok && step !== 'read') {
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: `claims.revision_${step === 'send' ? 'sent' : step === 'reject' ? 'rejected' : 'po_linked'}`,
        entityTable: 'payment_request_revisions', entityId: revisionId, after: payload, source });
    }
    return res;
  }

  const revision = !field && /^requests\/[^/]+\/revision$/.test(path);
  const resubmit = !field && /^requests\/[^/]+\/resubmit$/.test(path);
  const balance = !field && /^requests\/[^/]+\/balance$/.test(path);
  if (path === 'extract' || path === 'receipts' || path === 'requests' || resubmit || balance || revision) {
    const form = await readForm(request, path === 'receipts' ? MAX_CLAIM_FILES : MAX_FILES);
    if (form instanceof Response) return form;
    const files = await Promise.all(form.files.map(fileToUpload));
    const res = await forwardClaims(env, session, 'POST', `/${path}`, { ...form.data, files });
    if (res.ok && path !== 'extract') {
      const made = await res.clone().json<{ id?: string; receiptNo?: string; requestNo?: string; amountSen?: number }>().catch(() => null);
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: path === 'receipts' ? 'claims.receipt' : resubmit ? 'claims.request_resubmitted' : balance ? 'claims.request_balance' : revision ? 'claims.revision' : 'claims.request',
        entityTable: path === 'receipts' ? 'staff_receipts' : revision ? 'payment_request_revisions' : 'payment_requests', entityId: String(made?.id ?? ''),
        after: { no: made?.receiptNo ?? made?.requestNo, amountSen: form.data.amountSen ?? made?.amountSen, files: files.length,
          ...(balance ? { depositRequestId: path.split('/')[1] } : {}) }, source });
    }
    return res;
  }
  if (POST_FORMAL_INVOICE.test(path)) {
    const form = await readForm(request);
    if (form instanceof Response) return form;
    const files = await Promise.all(form.files.map(fileToUpload));
    const res = await forwardClaims(env, session, 'POST', `/${path}`, { files });
    if (res.ok) {
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'claims.formal_invoice_sent',
        entityTable: path.startsWith('requests/') ? 'payment_requests' : 'staff_receipts', entityId: path.split('/')[1] ?? '', after: { files: files.length }, source });
    }
    return res;
  }
  if (path === 'already-booked') {
    const body = await request.json<Record<string, unknown>>().catch(() => null);
    if (!body) return fail('VALIDATION', 'Send a JSON body.', 422);
    return forwardClaims(env, session, 'POST', '/already-booked', body);
  }
  const isReceiptWithdraw = /^receipts\/[^/]+\/withdraw$/.test(path);
  if (path === 'float/top-up-request' || isReceiptWithdraw || (!field && /^requests\/[^/]+\/(revision\/)?withdraw$/.test(path))) {
    const res = await forwardClaims(env, session, 'POST', `/${path}`, {});
    if (res.ok) {
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: path === 'float/top-up-request' ? 'claims.top_up_asked' : isReceiptWithdraw ? 'claims.receipt_deleted' : path.includes('/revision/') ? 'claims.revision_withdrawn' : 'claims.request_withdrawn',
        entityTable: path === 'float/top-up-request' ? 'petty_cash_floats' : isReceiptWithdraw ? 'staff_receipts' : 'payment_requests', entityId: path.split('/')[1] ?? '', source });
    }
    return res;
  }
  return fail('NOT_FOUND', 'Not found.', 404);
};
