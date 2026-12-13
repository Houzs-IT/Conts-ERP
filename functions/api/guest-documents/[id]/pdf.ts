import { type Env, one, fail } from '../../../_lib/db';
import { can } from '../../../_lib/access';
import { requireSession } from '../../../_lib/auth';
import { renderDocument } from '../../../_lib/guestDocumentPdf';
import { guestDocumentPdf } from '../../../_lib/guestDocumentPdfFile';
import { connectorSnapshot, seesFrom } from '../../../_lib/mcpRedact';

/** GET /api/guest-documents/:id/pdf — the print-ready document (Save as PDF from the browser), exactly as issued.
 *  A voided one prints with VOID across it and the reason. ?format=pdf: the same document as a real PDF file, drawn
 *  from the same snapshot (guestDocumentPdfFile.ts; the AI Connector's get_pdf and get_document use it). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!can(session, 'finance', 'view')) return fail('FORBIDDEN', 'Guest documents are for people with Finance access.', 403);
  const d = await one<any>(env, 'SELECT snapshot, voided_at, void_reason FROM issued_documents WHERE id = ?', String(params.id));
  if (!d) return fail('NOT_FOUND', 'That document does not exist.', 404);
  const snap = typeof d.snapshot === 'string' ? JSON.parse(d.snapshot) : d.snapshot;
  const voided = d.voided_at ? { at: d.voided_at, reason: d.void_reason } : null;
  const sp = new URL(request.url).searchParams;
  if (sp.get('format') === 'pdf') {
    // ?for=connector: the AI Connector's copy (get_pdf, get_document), drawn with the guest's phone and ID masked for
    // someone who does not see guest contact on the guest page (mcpRedact.ts). The parameter can only take away.
    const sees = seesFrom(session.role, session.levels?.finance ?? 'none', session.levels?.guests ?? 'none');
    const bytes = await guestDocumentPdf(sp.get('for') === 'connector' ? connectorSnapshot(snap, sees) : snap, voided);
    return new Response(bytes as unknown as BodyInit, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${String(snap.docNo ?? 'document').replace(/[^A-Za-z0-9._-]/g, '_')}.pdf"`, 'cache-control': 'private, no-store' } });
  }
  return renderDocument(snap, voided);
};
