/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client; `sb` is
   `any` throughout the SCM routes, no exported client type. */
type Sb = any;

import { DOWNSTREAM } from './autocount-convert-lines';

/**
 * Why an ancestor has to be sent before its child.
 *
 * `missing` — it is not in the account book at all, so the conversion cannot be
 *   built: AutoCount makes a DO / GR / invoice ONLY by carrying an earlier
 *   document into it.
 * `stale`  — it IS in the book, but the ERP is still holding an edit for it that
 *   never landed. The conversion would then be built from the version the book
 *   holds, which is not the version the operator is looking at.
 */
export type CascadeReason = 'missing' | 'stale';

export interface CascadeDoc {
  docType: 'SO' | 'PO' | 'DO' | 'GR' | 'IV' | 'PI';
  docId: string;
  docNo: string;
  linkedAcDocNo: string | null;
}

const UP: Record<string, {
  parentType: CascadeDoc['docType'];
  sourceParentCol: string;
  parentTable: string;
  parentNoCol: string;
}> = {
  IV: { parentType: 'DO', sourceParentCol: 'delivery_order_id', parentTable: 'delivery_orders', parentNoCol: 'do_number' },
  DO: { parentType: 'SO', sourceParentCol: 'doc_no', parentTable: 'mfg_sales_orders', parentNoCol: 'doc_no' },
  PI: { parentType: 'GR', sourceParentCol: 'grn_id', parentTable: 'grns', parentNoCol: 'grn_number' },
  GR: { parentType: 'PO', sourceParentCol: 'purchase_order_id', parentTable: 'purchase_orders', parentNoCol: 'po_number' },
};

const KEYED_BY_NUMBER = new Set(['SO']);

async function parentOf(sb: Sb, docType: string, docId: string): Promise<CascadeDoc | null> {
  const up = UP[docType];
  const spec = DOWNSTREAM[docType as keyof typeof DOWNSTREAM];
  if (!up || !spec) return null;

  const { data: lines, error } = await sb.from(spec.itemTable)
    .select(spec.sourceFk).eq(spec.itemFk, docId);
  if (error || !lines?.length) return null;
  const srcIds = [...new Set((lines as Array<Record<string, string | null>>)
    .map((l) => l[spec.sourceFk]).filter((v): v is string => !!v))];
  if (!srcIds.length) return null;

  const { data: srcLines, error: e2 } = await sb.from(spec.sourceItemTable)
    .select(up.sourceParentCol).in('id', srcIds);
  if (e2 || !srcLines?.length) return null;
  const parentKeys = [...new Set((srcLines as Array<Record<string, string | null>>)
    .map((r) => r[up.sourceParentCol]).filter((v): v is string => !!v))];
  if (parentKeys.length !== 1) return null;

  const keyCol = KEYED_BY_NUMBER.has(up.parentType) ? up.parentNoCol : 'id';
  const { data: head, error: e3 } = await sb.from(up.parentTable)
    .select(`id, ${up.parentNoCol}, linked_ac_docno`).eq(keyCol, parentKeys[0]).maybeSingle();
  if (e3 || !head) return null;
  const h = head as Record<string, string | null>;
  return {
    docType: up.parentType,
    docId: String(h.id ?? parentKeys[0]),
    docNo: String(h[up.parentNoCol] ?? ''),
    linkedAcDocNo: h.linked_ac_docno ?? null,
  };
}

export interface CascadeStep extends CascadeDoc {
  reason: CascadeReason;
  rowId: string | null;
  rowStatus: string | null;
}

/**
 * The oldest edit for this document that never reached the account book.
 *
 * PENDING OR FAILED, both. A pending edit is one the sweep has not taken yet; a
 * failed one is a sweep that gave up. From the operator's side they are the same
 * fact — the book does not have my change — and a cascade that handled only one
 * of them would fix half the cases and be impossible to explain.
 *
 * OLDEST, not newest. Two unsent edits are two changes in order, and sending the
 * newer one first would apply them backwards. The caller sends one per press;
 * the next press takes the next.
 */
export async function unsentEditFor(
  sb: Sb,
  companyId: number | null | undefined,
  docNo: string,
): Promise<{ id: string; status: string } | null> {
  if (!docNo) return null;
  let q = sb.from('autocount_outbox').select('id, status')
    .eq('doc_no', docNo).eq('op', 'edit').in('status', ['pending', 'failed'])
    .order('created_at', { ascending: true }).limit(1);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error || !data?.length) return null;
  const r = (data as Array<{ id: string; status?: string }>)[0];
  return { id: String(r.id), status: String(r.status ?? '') };
}

export async function ancestorsNeedingSend(
  sb: Sb,
  companyId: number | null | undefined,
  docType: string,
  docId: string | null,
  maxDepth = 4,
): Promise<CascadeStep[]> {
  if (!docId) return [];
  const steps: CascadeStep[] = [];
  let type = docType;
  let id: string | null = docId;
  const seen = new Set<string>([`${docType}:${docId}`]);

  for (let i = 0; i < maxDepth && id; i += 1) {
    const parent: CascadeDoc | null = await parentOf(sb, type, id);
    if (!parent) break;
    const key = `${parent.docType}:${parent.docId}`;
    if (seen.has(key)) break;
    seen.add(key);

    if (!parent.linkedAcDocNo) {
      const row = await newestOutboxRowWithStatus(sb, companyId, parent.docNo);
      steps.push({
        ...parent,
        reason: 'missing',
        rowId: row?.id ?? null,
        rowStatus: row?.status ?? null,
      });
    } else {
      const edit = await unsentEditFor(sb, companyId, parent.docNo);
      if (edit) {
        steps.push({ ...parent, reason: 'stale', rowId: edit.id, rowStatus: edit.status });
      }
    }
    type = parent.docType;
    id = parent.docId;
  }
  return steps.reverse();
}

export async function newestOutboxRowFor(
  sb: Sb,
  companyId: number | null | undefined,
  docNo: string,
): Promise<string | null> {
  return (await newestOutboxRowWithStatus(sb, companyId, docNo))?.id ?? null;
}

export async function newestOutboxRowWithStatus(
  sb: Sb,
  companyId: number | null | undefined,
  docNo: string,
): Promise<{ id: string; status: string } | null> {
  if (!docNo) return null;
  let q = sb.from('autocount_outbox').select('id, status')
    .eq('doc_no', docNo).order('created_at', { ascending: false }).limit(1);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error || !data?.length) return null;
  const r = (data as Array<{ id: string; status?: string }>)[0];
  return { id: String(r.id), status: String(r.status ?? '') };
}

/**
 * The document an outbox row is about, read before the row is sent.
 *
 * `send-now` takes a ROW id; the chain walk needs the DOCUMENT that row is for.
 * Company-scoped like every other read here — a row id is not a capability.
 */
export async function sendNowPeek(
  sb: Sb,
  rowId: string,
  companyId: number | null | undefined,
): Promise<{ docType: string; docId: string | null } | null> {
  let q = sb.from('autocount_outbox').select('doc_type, doc_id').eq('id', rowId);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q.maybeSingle();
  if (error || !data) return null;
  const r = data as { doc_type?: string | null; doc_id?: string | null };
  return { docType: String(r.doc_type ?? ''), docId: r.doc_id ?? null };
}
