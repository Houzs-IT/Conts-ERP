// Conts only (not part of Houzs's code): the purchase orders behind a supplier's revised quotation or invoice
// (request-revisions.ts). The reviewer edits the PO on the Purchase orders page as always; what each PO stood at when the
// document was sent is kept, so what was changed since is worked out here and nobody types it.
//   GET /mfg-purchase-orders/revised-documents   the documents waiting on a PO, for its page and the list's mark
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { poHasDownstream } from '../scm/lib/downstream-lock';
import { poIdsOfProjects } from '../scm/lib/po-project';
import { inChunks } from './petty-cash-store';
import type { PoLineSnap, PoSnapshot, RevisionRow } from './request-revisions';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
type Head = { id: string; po_number: string; po_date: string | null; status: string; total_sen: number; supplier_id: string; created_at: string };
export type PoChange = { name: string; beforeSen: number; nowSen: number };
export type PoCard = {
  id: string; poNumber: string; date: string | null; totalSen: number; received: boolean;
  /** Raised after the document was sent. */
  isNew: boolean;
  /** Its total when the document was sent; null when it was not there yet. */
  wasTotalSen: number | null; lines: PoLineSnap[]; changes: PoChange[];
};
const HEAD = 'id, po_number, po_date, status, total_sen, supplier_id, created_at';
const MAX_SUGGESTED = 10;

const headsOf = (sb: Db, companyId: number, ids: string[]): Promise<Head[]> => inChunks<Head>([...new Set(ids)], (part, f, t) =>
  sb.from('purchase_orders').select(HEAD).eq('company_id', companyId).in('id', part).order('id').range(f, t));

async function linesOf(sb: Db, ids: string[]): Promise<Map<string, PoLineSnap[]>> {
  const rows = await inChunks<{ id: string; purchase_order_id: string; line_no: number | null; item_code: string | null; material_name: string | null; description: string | null; qty: number; line_total_sen: number }>(ids, (part, f, t) =>
    sb.from('purchase_order_items').select('id, purchase_order_id, line_no, item_code, material_name, description, qty, line_total_sen').in('purchase_order_id', part).order('id').range(f, t));
  const out = new Map<string, PoLineSnap[]>();
  for (const l of rows.sort((a, b) => Number(a.line_no ?? 0) - Number(b.line_no ?? 0))) {
    out.set(l.purchase_order_id, [...(out.get(l.purchase_order_id) ?? []), { id: l.id, name: l.description || l.material_name || l.item_code || 'Item', code: l.item_code, qty: Number(l.qty), sen: Number(l.line_total_sen) }]);
  }
  return out;
}

/** The supplier's POs for these projects that are not among `except`, newest first. */
async function suggested(sb: Db, companyId: number, supplierId: string | null, projectIds: number[], except: string[]): Promise<Head[]> {
  if (!supplierId || projectIds.length === 0) return [];
  const { ids, error } = await poIdsOfProjects(sb, companyId, projectIds);
  if (error) throw new Error(error);
  return (await headsOf(sb, companyId, ids.filter((id) => !except.includes(id))))
    .filter((p) => p.supplier_id === supplierId && p.status !== 'CANCELLED').sort((a, b) => b.po_number.localeCompare(a.po_number)).slice(0, MAX_SUGGESTED);
}

export async function snapshotOf(sb: Db, companyId: number, of: { poIds: string[]; supplierId: string | null; projectIds: number[] }): Promise<PoSnapshot> {
  const heads = [...await headsOf(sb, companyId, of.poIds), ...await suggested(sb, companyId, of.supplierId, of.projectIds, of.poIds)];
  const lines = await linesOf(sb, heads.map((h) => h.id));
  return Object.fromEntries(heads.map((h) => [h.id, { totalSen: Number(h.total_sen), lines: lines.get(h.id) ?? [] }]));
}

/** What differs between a PO as it was and as it is: a line kept by its id, else by its name (an edit may write it anew). */
export function poChanges(was: readonly PoLineSnap[], is: readonly PoLineSnap[]): PoChange[] {
  const left = [...is];
  const take = (find: (l: PoLineSnap) => boolean) => { const i = left.findIndex(find); return i < 0 ? null : left.splice(i, 1)[0]!; };
  const pairs = was.map((w) => ({ w, n: take((l) => l.id === w.id) }));
  for (const p of pairs) p.n ??= take((l) => l.name === p.w.name);
  return [
    ...pairs.filter(({ w, n }) => !n || n.sen !== w.sen || n.name !== w.name).map(({ w, n }) => ({ name: n && n.name !== w.name ? `${w.name} → ${n.name}` : w.name, beforeSen: w.sen, nowSen: n?.sen ?? 0 })),
    ...left.map((n) => ({ name: n.name, beforeSen: 0, nowSen: n.sen })),
  ];
}

async function cardsOf(sb: Db, rev: RevisionRow, heads: Head[]): Promise<PoCard[]> {
  const lines = await linesOf(sb, heads.map((h) => h.id));
  return Promise.all(heads.map(async (h) => {
    const was = rev.po_snapshot[h.id] ?? null, is = lines.get(h.id) ?? [];
    return {
      id: h.id, poNumber: h.po_number, date: h.po_date, totalSen: Number(h.total_sen), received: (await poHasDownstream(sb, h.id)) !== null,
      isNew: !was && h.created_at > rev.sent_at, wasTotalSen: was ? was.totalSen : null, lines: is, changes: was ? poChanges(was.lines, is) : [],
    };
  }));
}

export type RevisionPos = { linked: PoCard[]; suggested: PoCard[]; gate: PoGate };
/** The POs of one revision: those it is for, and those of the same supplier and project it may be for. */
export async function posOfRevision(sb: Db, companyId: number, rev: RevisionRow, billTotalSen: number): Promise<RevisionPos> {
  const [{ data: q }, { data: ls }] = await Promise.all([
    sb.from('payment_requests').select('supplier_id').eq('id', rev.request_id).maybeSingle(),
    sb.from('payment_request_lines').select('project_id').eq('request_id', rev.request_id),
  ]);
  const projects = [...new Set(((ls ?? []) as Array<{ project_id: number | null }>).map((l) => l.project_id).filter((p): p is number => p != null))];
  const heads = (await headsOf(sb, companyId, rev.po_ids)).filter((h) => h.status !== 'CANCELLED').sort((a, b) => a.po_number.localeCompare(b.po_number));
  const others = await suggested(sb, companyId, (q as { supplier_id: string | null } | null)?.supplier_id ?? null, projects, rev.po_ids);
  const [linked, more] = await Promise.all([cardsOf(sb, rev, heads), cardsOf(sb, rev, others)]);
  return { linked, suggested: more, gate: poGate(linked, { oldSen: billTotalSen, newSen: Number(rev.new_total_sen) }) };
}

/** Whether the POs say what the revised document says: AGREES (their total is the new total, or moved by the same
 *  amount), LOCKED (goods received and the total goes down: finance handles it), else OFF by `gapSen`. */
export type PoGate = { state: 'AGREES' | 'LOCKED' | 'OFF'; totalSen: number; gapSen: number };
export function poGate(linked: ReadonlyArray<Pick<PoCard, 'totalSen' | 'wasTotalSen' | 'received'>>, t: { oldSen: number; newSen: number }): PoGate {
  const totalSen = linked.reduce((n, p) => n + p.totalSen, 0), wasSen = linked.reduce((n, p) => n + (p.wasTotalSen ?? 0), 0);
  /* A PO that never stood at the old total (part of the job, or more than it) is judged by how much it moved. */
  const wanted = wasSen === 0 || wasSen === t.oldSen ? t.newSen : wasSen + t.newSen - t.oldSen;
  const gapSen = wanted - totalSen;
  if (linked.length > 0 && (gapSen === 0 || totalSen === t.newSen)) return { state: 'AGREES', totalSen, gapSen: 0 };
  if (t.newSen < t.oldSen && linked.some((p) => p.received)) return { state: 'LOCKED', totalSen, gapSen };
  return { state: 'OFF', totalSen, gapSen };
}

/** The revised documents on POs, for the Purchase orders pages: those waiting for the reviewer with every PO they may be
 *  for, and for one PO (?poId=) also what was changed on it for those already sent on. */
export const poRevisedDocumentsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const poId = String(c.req.query('poId') ?? '');
  const cols = 'id, company_id, request_id, ap_invoice_id, kind, status, old_total_sen, new_total_sen, po_ids, po_snapshot, reviewed_by, reviewed_at, sent_at';
  const { data, error } = await sb.from('payment_request_revisions').select(cols).eq('company_id', co.companyId).in('status', poId ? ['REVIEW', 'FINANCE', 'ACCEPTED'] : ['REVIEW']).order('sent_at', { ascending: false }).limit(500);
  if (error) return c.json({ error: 'load_failed', message: 'The revised documents did not load.' }, 500);
  const rows = ((data ?? []) as RevisionRow[]).filter((r) => !poId || r.po_ids.includes(poId) || (r.status === 'REVIEW' && r.po_snapshot[poId]));
  const { data: reqs } = rows.length ? await sb.from('payment_requests').select('id, request_no').in('id', [...new Set(rows.map((r) => r.request_id))]) : { data: [] };
  const no = new Map(((reqs ?? []) as Array<{ id: string; request_no: string }>).map((q) => [q.id, q.request_no]));
  const now = poId ? (await linesOf(sb, [poId])).get(poId) ?? [] : [];
  const head = poId ? (await headsOf(sb, co.companyId, [poId])).at(0) : undefined;
  return c.json({
    documents: rows.map((r) => {
      const was = poId ? r.po_snapshot[poId] : undefined;
      return {
        id: r.id, requestNo: no.get(r.request_id) ?? '', kind: r.kind, waiting: r.status === 'REVIEW', oldTotalSen: Number(r.old_total_sen), newTotalSen: Number(r.new_total_sen),
        /* Its own POs, or, when it named none, those it may be for. */
        poIds: r.po_ids.length ? r.po_ids : Object.keys(r.po_snapshot),
        changes: was ? poChanges(was.lines, now) : [], wasTotalSen: was?.totalSen ?? null, nowTotalSen: head ? Number(head.total_sen) : null, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, sentAt: r.sent_at,
      };
    }),
  });
};
