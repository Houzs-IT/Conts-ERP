/* Whose quotation it is (owner, 26 Dec 2026, decision 2 option A: a salesperson sees their own whole chain). A scoped
   caller (lib/salesScope.ts: themselves and everyone who reports to them) sees a quotation when
     - its salesperson is in their scope: the current revision's, else its project's, the one converting it would take
       (lib/renovation-so.ts);
     - or it became a sales order they may see: shared with them, open to all, or sold by no one (the SO rule);
     - or no one sells it and it was never converted: open to everyone, as an order with no salesperson is (owner,
       25 Nov 2026).
   Anything else answers as missing, in the list and by address. View-all callers see every quotation, as before.
   The facts are read through PostgREST and decided here, so the list and the detail cannot disagree. */
import type { Variables } from '../env';
import { UUID_RE } from './doc-ref';
import { chunkIn, paginateAll } from './paginate-all';
import { RenoError } from './renovation-db';
import { soRowInScope, SO_SCOPE_COLS, type SoScopeRow } from './salesScope';

type Sb = Variables['supabase'];

export interface QuotationOwner {
  id: string;
  /** The current revision's salesperson, else its project's; null when neither names one. */
  salespersonId: string | null;
  convertedSoDocNo: string | null;
  /** The order it was converted to, as read; null when it was not converted or that order is gone. */
  convertedSo: SoScopeRow | null;
}

export function quotationInScope(q: QuotationOwner, scopeIds: readonly string[]): boolean {
  if (q.salespersonId !== null && scopeIds.includes(q.salespersonId)) return true;
  if (q.convertedSo !== null && soRowInScope(q.convertedSo, scopeIds)) return true;
  return q.salespersonId === null && q.convertedSoDocNo === null;
}

interface HeadRow { id: string; current_rev: number | string; project_id: number | string | null; converted_so_doc_no: string | null }
interface RevisionRow { quotation_id: string; rev_no: number | string; salesperson_id: string | null }
interface ProjectRow { id: number | string; salesperson_staff_id: string | null }
interface OrderRow extends SoScopeRow { doc_no: string }

const HEAD_COLS = 'id, current_rev, project_id, converted_so_doc_no';

const unreadable = (detail: string): RenoError => {
  console.error('[renovation] quotation scope read failed:', detail);
  return new RenoError(503, 'database_busy', 'The quotations could not be read just now. Please try again.');
};

async function ownersOf(sb: Sb, heads: readonly HeadRow[]): Promise<QuotationOwner[]> {
  if (heads.length === 0) return [];
  const projectIds = [...new Set(heads.flatMap((h) => (h.project_id === null ? [] : [Number(h.project_id)])))];
  const soDocNos = [...new Set(heads.flatMap((h) => (h.converted_so_doc_no === null ? [] : [h.converted_so_doc_no])))];
  const [revisions, projects, orders] = await Promise.all([
    chunkIn<RevisionRow>(heads.map((h) => h.id), (batch, from, to) =>
      sb.from('reno_quotation_revisions').select('quotation_id, rev_no, salesperson_id').in('quotation_id', batch).order('id').range(from, to)),
    chunkIn<ProjectRow, number>(projectIds, (batch, from, to) =>
      sb.schema('public').from('projects').select('id, salesperson_staff_id').in('id', batch).order('id').range(from, to)),
    chunkIn<OrderRow>(soDocNos, (batch, from, to) =>
      sb.from('mfg_sales_orders').select(`doc_no, ${SO_SCOPE_COLS}`).in('doc_no', batch).order('doc_no').range(from, to)),
  ]);
  const failed = revisions.error ?? projects.error ?? orders.error;
  if (failed) throw unreadable(failed.message);
  const currentRev = new Map(heads.map((h) => [h.id, Number(h.current_rev)]));
  const revisionSalesperson = new Map<string, string | null>();
  for (const r of revisions.data) {
    if (currentRev.get(r.quotation_id) === Number(r.rev_no)) revisionSalesperson.set(r.quotation_id, r.salesperson_id);
  }
  const projectSalesperson = new Map(projects.data.map((p) => [Number(p.id), p.salesperson_staff_id]));
  const orderByDocNo = new Map(orders.data.map((o) => [o.doc_no, o]));
  return heads.map((h) => ({
    id: h.id,
    salespersonId: revisionSalesperson.get(h.id) ?? (h.project_id === null ? null : projectSalesperson.get(Number(h.project_id)) ?? null),
    convertedSoDocNo: h.converted_so_doc_no,
    convertedSo: h.converted_so_doc_no === null ? null : orderByDocNo.get(h.converted_so_doc_no) ?? null,
  }));
}

/** The quotations of this company the caller may see, or null when they see every one (a view-all caller). */
export async function visibleQuotationIds(sb: Sb, companyId: number, scopeIds: string[] | null): Promise<string[] | null> {
  if (scopeIds === null) return null;
  const heads = await paginateAll<HeadRow>((from, to) =>
    sb.from('reno_quotations').select(HEAD_COLS).eq('company_id', companyId).order('id').range(from, to));
  if (heads.error) throw unreadable(heads.error.message);
  return (await ownersOf(sb, heads.data ?? [])).filter((q) => quotationInScope(q, scopeIds)).map((q) => q.id);
}

/** For a quotation asked for by its id or number: false answers as missing. One that does not exist is left to the
 *  read, which says so itself. */
export async function quotationVisibleTo(sb: Sb, companyId: number, scopeIds: string[] | null, idOrQuoteNo: string): Promise<boolean> {
  if (scopeIds === null) return true;
  const { data, error } = await sb.from('reno_quotations').select(HEAD_COLS).eq('company_id', companyId)
    .eq(UUID_RE.test(idOrQuoteNo) ? 'id' : 'quote_no', idOrQuoteNo).limit(1);
  if (error) throw unreadable(error.message);
  const owner = (await ownersOf(sb, data as HeadRow[])).at(0);
  return !owner || quotationInScope(owner, scopeIds);
}
