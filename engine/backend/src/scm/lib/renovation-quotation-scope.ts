/* Whose quotation it is (owner, 26 Dec 2026, decision 2 option A: a salesperson sees their own whole chain). A scoped
   caller (lib/salesScope.ts: themselves and everyone who reports to them) sees a quotation when
     - its salesperson is in their scope: the current revision's, else its project's, the one converting it would take
       (lib/renovation-so.ts), else the person who opened it (owner, 26 Dec 2026: "a quotation belongs to whoever opened
       it; how can it have no salesperson?");
     - or it became a sales order they may see: shared with them, open to all, or sold by no one (the SO rule).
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
  /** The current revision's salesperson, else its project's, else the person who opened it; null when none is known. */
  salespersonId: string | null;
  /** The order it was converted to, as read; null when it was not converted or that order is gone. */
  convertedSo: SoScopeRow | null;
}

export function quotationInScope(q: QuotationOwner, scopeIds: readonly string[]): boolean {
  if (q.salespersonId !== null && scopeIds.includes(q.salespersonId)) return true;
  return q.convertedSo !== null && soRowInScope(q.convertedSo, scopeIds);
}

interface HeadRow {
  id: string; current_rev: number | string; project_id: number | string | null; converted_so_doc_no: string | null; created_by: string | null;
}
interface RevisionRow { quotation_id: string; rev_no: number | string; salesperson_id: string | null }
interface ProjectRow { id: number | string; salesperson_staff_id: string | null }
interface OrderRow extends SoScopeRow { doc_no: string }
interface StaffRow { id: string; name: string | null; user_id: number | string }

const HEAD_COLS = 'id, current_rev, project_id, converted_so_doc_no, created_by';

const unreadable = (detail: string): RenoError => {
  console.error('[renovation] quotation scope read failed:', detail);
  return new RenoError(503, 'database_busy', 'The quotations could not be read just now. Please try again.');
};

/** A person's name as two spellings of it compare: spaces trimmed and single, any case. */
const personNameKey = (name: string | null | undefined): string => (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/* Who opened a quotation is kept only as a name: reno_quotations.created_by holds the signed-in person's name, or the
   email of an account with no name (routes/renovation.ts actorOf), never an id. An account's staff rows carry the
   same name, with the same email stand-in (scm.sync_user_to_staff), so the name finds the person while exactly one
   account carries it. A name two accounts share, or one no account carries now (renamed since), names no one: such a
   quotation stays with the callers who see every quotation, and setting its salesperson gives it back to someone.
   Any one of the account's staff rows will do: the scope holds every staff row of each account in it. */
async function openersByName(sb: Sb, names: readonly string[]): Promise<Map<string, string>> {
  const wanted = new Set(names.map(personNameKey).filter((k) => k !== ''));
  if (wanted.size === 0) return new Map();
  const staff = await paginateAll<StaffRow>((from, to) =>
    sb.from('staff').select('id, name, user_id').not('user_id', 'is', null).order('id').range(from, to));
  if (staff.error) throw unreadable(staff.error.message);
  const byName = new Map<string, { accounts: Set<string>; staffId: string }>();
  for (const s of staff.data ?? []) {
    const key = personNameKey(s.name);
    if (!wanted.has(key)) continue;
    const seen = byName.get(key);
    if (seen) seen.accounts.add(String(s.user_id));
    else byName.set(key, { accounts: new Set([String(s.user_id)]), staffId: s.id });
  }
  return new Map([...byName].filter(([, v]) => v.accounts.size === 1).map(([key, v]) => [key, v.staffId]));
}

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
  const salespeople = heads.map((h) =>
    revisionSalesperson.get(h.id) ?? (h.project_id === null ? null : projectSalesperson.get(Number(h.project_id)) ?? null));
  const openers = await openersByName(sb, heads.flatMap((h, i) => (salespeople[i] === null && h.created_by ? [h.created_by] : [])));
  return heads.map((h, i) => ({
    id: h.id,
    salespersonId: salespeople[i] ?? openers.get(personNameKey(h.created_by)) ?? null,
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
