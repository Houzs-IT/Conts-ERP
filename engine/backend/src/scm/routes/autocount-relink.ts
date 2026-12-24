import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { activeCompanyId } from '../lib/companyScope';
import { callAcRead } from '../../services/autocount-host-read';
import { planLineRelink, type BookLine } from '../lib/autocount-relink-lines';
import { bindingsFor } from '../lib/autocount-outbox';
import { resolveAcItemCode } from '../../services/autocount-item-code';
import { NEW_LINE_TABLE } from '../lib/autocount-line-keys';

const RELINK_KEYS = ['scm.autocount.requeue', '*'] as const;

const DOC = {
  SO: { lineTable: NEW_LINE_TABLE.SO, parentCol: 'doc_no', headerTable: 'mfg_sales_orders', headerKey: 'doc_no', headerCols: 'linked_ac_docno', resolve: 'docNo' },
  PO: { lineTable: NEW_LINE_TABLE.PO, parentCol: 'purchase_order_id', headerTable: 'purchase_orders', headerKey: 'po_number', headerCols: 'id, linked_ac_docno', resolve: 'headerId' },
  DO: { lineTable: 'delivery_order_items', parentCol: 'delivery_order_id', headerTable: 'delivery_orders', headerKey: 'id', headerCols: 'id, linked_ac_docno', resolve: 'outboxDocId' },
  GR: { lineTable: 'grn_items', parentCol: 'grn_id', headerTable: 'grns', headerKey: 'id', headerCols: 'id, linked_ac_docno', resolve: 'outboxDocId' },
  IV: { lineTable: 'sales_invoice_items', parentCol: 'sales_invoice_id', headerTable: 'sales_invoices', headerKey: 'id', headerCols: 'id, linked_ac_docno', resolve: 'outboxDocId' },
  PI: { lineTable: 'purchase_invoice_items', parentCol: 'purchase_invoice_id', headerTable: 'purchase_invoices', headerKey: 'id', headerCols: 'id, linked_ac_docno', resolve: 'outboxDocId' },
} as const;

type DocKind = keyof typeof DOC;

export const autocountRelinkLinesHandler = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
) => {
  if (!RELINK_KEYS.some((k) => hasHouzsPerm(c, k))) {
    return c.json({
      error: 'forbidden',
      message: 'Matching a document up against the account book reads it and writes line '
        + `identity, so it is limited to ${RELINK_KEYS.join(' or ')}.`,
    }, 403);
  }

  const body = await c.req.json().catch(() => ({})) as { docType?: string; docNo?: string };
  const docType = String(body.docType ?? '').trim().toUpperCase() as DocKind;
  const docNo = String(body.docNo ?? '').trim();
  const spec = DOC[docType];
  if (!spec) {
    return c.json({
      error: 'invalid_doc_type',
      message: `docType must be one of ${Object.keys(DOC).join(', ')}.`,
    }, 400);
  }
  if (!docNo) return c.json({ error: 'invalid_doc_no', message: '`docNo` is required.' }, 400);

  const sb = c.get('supabase');
  const companyId = activeCompanyId(c);

  let headerKeyValue = docNo;
  if (spec.resolve === 'outboxDocId') {
    const { data: ob, error: obErr } = await sb.from('autocount_outbox')
      .select('doc_id')
      .eq('company_id', companyId)
      .eq('doc_type', docType)
      .eq('doc_no', docNo)
      .not('doc_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (obErr) return c.json({ error: 'read_failed', reason: obErr.message }, 500);
    const docId = (ob as { doc_id?: string | null } | null)?.doc_id ?? null;
    if (!docId) return c.json({ error: 'not_found', message: 'no queued row carries a document id for this document.' }, 404);
    headerKeyValue = docId;
  }

  /* The document has to be OURS before we read it out of the book — the company
     predicate is the whole tenant boundary on this client (it is the service
     role, so no policy is evaluated). */
  const { data: header, error: headerErr } = await sb.from(spec.headerTable)
    .select(spec.headerCols)
    .eq(spec.headerKey, headerKeyValue)
    .eq('company_id', companyId)
    .maybeSingle();
  if (headerErr) return c.json({ error: 'read_failed', reason: headerErr.message }, 500);
  if (!header) return c.json({ error: 'not_found' }, 404);

  const bookDocNo = (header as { linked_ac_docno?: string | null }).linked_ac_docno ?? docNo;

  const read = await callAcRead(c.env, 'doc_read', { DocType: docType, DocNo: bookDocNo });
  if (!read.ok) {
    return c.json({
      ok: false,
      error: read.error,
      message: 'The account book could not be read, so nothing was matched or changed.',
    }, 502);
  }
  const bookLines = Array.isArray(read.body?.lines) ? (read.body?.lines as BookLine[]) : [];

  const parentValue = spec.resolve === 'docNo'
    ? docNo
    : String((header as { id?: unknown }).id ?? '');
  const { data: rows, error: rowsErr } = await sb.from(spec.lineTable)
    .select('id, item_code, description2, linked_ac_dtlkey')
    .eq(spec.parentCol, parentValue);
  if (rowsErr) return c.json({ error: 'read_failed', reason: rowsErr.message }, 500);

  const rowsIn = (rows ?? []) as Array<Record<string, unknown>>;
  const bindings = await bindingsFor(
    sb, companyId, rowsIn.map((r) => String(r.item_code ?? '')),
  ).catch(() => new Map<string, string>());
  const erpLines = rowsIn.map((r) => {
    const own = (r.item_code as string | null) ?? null;
    const res = own ? resolveAcItemCode(own, { bindings }) : null;
    return {
      id: String(r.id),
      acItemCode: res?.ok ? res.acItemCode : own,
      desc2: (r.description2 as string | null) ?? null,
      dtlKey: r.linked_ac_dtlkey == null ? null : Number(r.linked_ac_dtlkey),
    };
  });

  const plan = planLineRelink({ bookLines, erpLines });

  let stamped = 0;
  const failed: string[] = [];
  for (const a of plan.assign) {
    const { error } = await sb.from(spec.lineTable)
      .update({ linked_ac_dtlkey: a.dtlKey })
      .eq('id', a.id)
      .is('linked_ac_dtlkey', null);
    if (error) failed.push(`${a.itemCode}: ${error.message}`);
    else stamped += 1;
  }

  return c.json({
    ok: true,
    docType,
    docNo,
    bookLines: bookLines.length,
    alreadyKeyed: plan.alreadyKeyed,
    matched: stamped,
    couldNotMatch: [...plan.refused, ...failed],
    message: stamped > 0
      ? `${stamped} line(s) matched up against the account book. Save the document again.`
      : plan.refused.length > 0
        ? 'These lines cannot be told apart in the account book, so no matcher can '
          + 'choose between them. The document can still be sent by REBUILDING its '
          + 'lines from the ERP — that replaces the account book lines with these '
          + 'ones and cannot be undone.'
        : 'Nothing could be matched — the document is unchanged.',
  });
};
