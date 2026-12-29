import { type Env, all, one, run, json, fail, audit, nowIso, mytToday } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { isAssignee } from '../../../../_lib/maintenance';
import { mayOpenFile } from '../../../../_lib/fileAccess';
import { fileToUpload, forwardClaims } from '../../../../_lib/claimsForward';
import { bankProblem } from '../../../../../src/lib/claimBank';
import { scmEngineConfigured } from '../../../../_lib/scmEngine';

/** GET /api/maintenance/issues/:id/documents — the job's files: before and after photos and videos, the proof of
 *  work and the invoice, oldest first, each with its download address. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Cleaners and technicians cannot open maintenance files here.', 403);
  const id = String(params.id);
  if (!(await one(env, 'SELECT 1 AS x FROM maintenance_issues WHERE id = ?', id))) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  const rows = await all<any>(env, `
    SELECT d.id, d.kind, d.file_name, d.mime_type, d.byte_size, d.created_at, d.uploaded_by, u.full_name AS uploader
    FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.maintenance_id = ? ORDER BY d.created_at`, id);
  return json({
    // Only what this person can open (the download applies the same rule).
    data: rows.filter(r => session.role === 'management' || r.uploaded_by === session.userId || mayOpenFile(session.levels ?? {}, { kind: r.kind, maintenance_id: id })).map(r => ({
      id: r.id, kind: r.kind, url: `/api/documents/${r.id}/download`, fileName: r.file_name, mimeType: r.mime_type,
      byteSize: Number(r.byte_size), uploadedAt: r.created_at, uploader: r.uploader ?? null,
      // Photos and videos carry their stage in the file name ("before-...", "after-...").
      stage: r.kind === 'photo' || r.kind === 'video' ? (String(r.file_name).startsWith('after-') ? 'after' : 'before') : null,
    })),
  });
};

const MAX_BYTES = 15 * 1024 * 1024;

/** POST /api/maintenance/issues/:id/documents — multipart `file`, `kind`:
 *  purchase — the job's claim (chew, 12 Nov 2026: the Claim box, on the phone and the desk alike): the invoice for
 *    something the person paid for the job. With `amountSen`, and optionally `spendDate` and `vendorName`, it is
 *    also handed in as a receipt on this job, to be paid back; the job's cost, never charged to the owner again (finance,
 *    28-29 Oct 2026). Paid back from the person's petty cash (Petty Cash (Claim), the default), or with
 *    `payBack`=finance (Direct Claim to Me) by finance, to the bank sent as `bankName`, `accountNo` and
 *    `accountName`: kept on the claim only, never on the person's saved records.
 *  pod — "Receipt / Proof of work and product" (the second box): stored on the job only.
 *  claim, invoice, receipt — the old kinds, no longer offered on the screens; still taken, and the files already on
 *    jobs keep them.
 *  Accounts pay the contractor from these, and they back the expense on the owner statement. A technician on the phone
 *  adds them only to a job that is theirs and still open. Stored in R2 (binding MEDIA); without that binding the request
 *  is refused, not faked. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!env.MEDIA) return fail('NOT_CONFIGURED', 'File upload is not set up yet. Ask an administrator to enable media storage.', 501);

  const id = String(params.id);
  const issue = await one<{ id: string; unit_id: string; state: string }>(env, 'SELECT id, unit_id, state FROM maintenance_issues WHERE id = ?', id);
  if (!issue) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  const field = isFieldRole(session.role);
  if (field && !(await isAssignee(env, id, session.userId))) return fail('FORBIDDEN', 'That job is assigned to someone else.', 403);
  if (field && issue.state === 'resolved') return fail('CONFLICT', 'That job is closed. Ask the office to reopen it.', 409);

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return fail('VALIDATION', 'Attach a file.', 422);
  if (file.size > MAX_BYTES) return fail('VALIDATION', 'That file is too large (15 MB limit).', 422);
  const kind = ['pod', 'invoice', 'claim', 'receipt', 'purchase'].includes(String(form?.get('kind'))) ? String(form?.get('kind')) : 'other'; // counted as a document, not a photo
  const amountSen = Number(form?.get('amountSen'));
  const spendDate = /^\d{4}-\d{2}-\d{2}$/.test(String(form?.get('spendDate') ?? '')) ? String(form?.get('spendDate')) : null;
  const payBack = String(form?.get('payBack') ?? '') === 'finance' ? 'finance' : 'float';
  const bank = { bankName: String(form?.get('bankName') ?? ''), accountNo: String(form?.get('accountNo') ?? ''), accountName: String(form?.get('accountName') ?? '') };
  // A purchase is checked before anything is saved: what the finance system would refuse is refused here first.
  if (kind === 'purchase') {
    if (!(Number.isInteger(amountSen) && amountSen > 0)) return fail('VALIDATION', 'Enter the amount on the receipt.', 422, { amountSen: 'Enter the amount.' });
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) return fail('VALIDATION', 'A receipt must be a photo (JPEG, PNG, WebP) or a PDF.', 422);
    if (spendDate && spendDate > mytToday()) return fail('VALIDATION', 'The receipt date cannot be in the future.', 422, { spendDate: 'Check the date.' });
    const badBank = payBack === 'finance' ? bankProblem(bank) : null;
    if (badBank) return fail('VALIDATION', 'Enter the bank the money goes to: the bank, the account number (digits only) and the name on the account.', 422, { [badBank]: 'Check this.' });
  }
  const upload = kind === 'purchase' ? await fileToUpload(file) : null;

  /* A purchase's document and receipt share one id the phone chooses, so sending it again after a lost reply finds
     both instead of making a second receipt and paying twice. */
  const asked = String(form?.get('receiptId') ?? '').toLowerCase();
  const docId = kind === 'purchase' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(asked) ? asked : crypto.randomUUID();
  const key = `maintenance/${id}/${docId}`;
  if (!(await one(env, 'SELECT 1 AS x FROM documents WHERE id = ?', docId))) {
    await env.MEDIA.put(key, file, { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
    await run(env, `
      INSERT INTO documents (id, kind, file_name, mime_type, byte_size, storage_key, unit_id, maintenance_id, uploaded_by, captured_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      docId, kind, file.name.slice(0, 120), file.type || 'application/octet-stream', file.size, key, issue.unit_id, id, session.userId, nowIso(), nowIso());
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.document', entityTable: 'maintenance_issues', entityId: id, after: { documentId: docId, kind }, source: field ? 'field_app' : 'web' });
  }
  if (!upload) return json({ documentId: docId }, 201);
  /* A job given to the technician by name only is theirs (isAssignee); the finance system knows jobs by account, so the
     account is written on the job before the receipt goes. */
  if (field) await run(env, 'UPDATE maintenance_issues SET assignee_user_id = ? WHERE id = ? AND assignee_user_id IS NULL', session.userId, id).catch(() => undefined);
  // The same photo is handed in as a receipt on this job; the document stays saved even if the finance system is down.
  const res = await forwardClaims(env, session, 'POST', '/receipts', {
    id: docId, ...(spendDate ? { spendDate } : {}), amountSen, vendorName: form?.get('vendorName') ? String(form.get('vendorName')).slice(0, 200) : undefined,
    /* The copy of the engine holds the sample repairs only: a reviewer's own job goes as its unit. */
    lines: [env.REVIEW && scmEngineConfigured(env) && !id.startsWith('rv-repair-') ? { unitId: issue.unit_id, amountSen } : { maintenanceIssueId: id, amountSen }], files: [upload], ...(payBack === 'finance' ? { payBack, bank } : {}),
  });
  const body = await res.json<{ id?: string; receiptNo?: string; route?: string; error?: { message?: string } }>().catch(() => null);
  if (!res.ok || !body?.receiptNo) return json({ documentId: docId, receipt: 'failed', message: body?.error?.message ?? null }, 201);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'claims.receipt', entityTable: 'staff_receipts', entityId: String(body.id), after: { no: body.receiptNo, amountSen, maintenanceId: id, payBack }, source: field ? 'field_app' : 'web' });
  return json({ documentId: docId, receipt: { receiptNo: body.receiptNo, route: body.route } }, 201);
};

