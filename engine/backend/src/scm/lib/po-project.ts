/* A purchase order's project (scm.purchase_orders.project_id), and each of its lines' (migration 0490).
 *
 * A PO raised from a sales order or a production order takes its project from there (migration 0116's line trigger;
 * singleMaterialProject for a production order's materials). One raised by hand names it on the form (finance, 14 Dec
 * 2026, from a petty cash receipt; chew, 16 Dec 2026, any PO raised by hand) and can name or change it once saved
 * (routes/po-project.ts). A line can name its own (chew, 16 Dec 2026: "per item line 可能多个project呢？"); one that names
 * none follows the PO's.
 *
 * The project the lines come from always wins: the project's own page finds such a PO through its lines
 * (services/renovation/documents.ts), so naming another one by hand would show one purchase on two projects. Which
 * project a line is for is one rule, the view scm.v_po_line_projects: everything that splits or lists a PO by project
 * reads it, here or in SQL. */
import type { Variables } from '../env';
import { scopeToCompanyIdOrOpen } from './companyScope';
import type { FieldChange } from './entity-audit';
import { chunkIn } from './paginate-all';
import { spreadByWeight } from './reno-contract-lines';
import { loadMaterialsForLines, singleMaterialProject } from './renovation-po-material-lines';

type Sb = Variables['supabase'];
type CompanyId = number | null | undefined;

export type PoProject = { id: number; code: string | null; name: string | null };
/** The project a request names; `null` when it names none. */
type ProjectRefusal = { ok: false; status: 400 | 500; body: { error: string; reason: string } };
export type NamedProject = { ok: true; project: PoProject | null } | ProjectRefusal;
export type LineProject = { projectId: number | null; from: 'sales order' | 'production order' | null };
export type LineProjectRead = ({ ok: true } & LineProject) | { ok: false; reason: string };

/** "RN-2610-001 · Vista Harmoni B-8-2", as the order's history shows it. */
export const poProjectLabel = (p: PoProject): string => [p.code, p.name].filter(Boolean).join(' · ') || `Project ${p.id}`;

/** Reads the project a request names (`body.projectId`), which must be one of this company's. */
export async function readNamedProject(sb: Sb, companyId: CompanyId, raw: unknown): Promise<NamedProject> {
  if (raw == null || raw === '') return { ok: true, project: null };
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, status: 400, body: { error: 'bad_project', reason: 'The project is not valid.' } };
  const { data, error } = await scopeToCompanyIdOrOpen(sb.schema('public').from('projects').select('id, code, name').eq('id', id), companyId).maybeSingle();
  if (error) return { ok: false, status: 500, body: { error: 'load_failed', reason: error.message } };
  if (!data) return { ok: false, status: 400, body: { error: 'bad_project', reason: 'That project is not one of this company\'s.' } };
  return { ok: true, project: data as PoProject };
}

/** The projects these ids are, by id (their names for a page; a project no longer there is left out). */
export async function projectsById(sb: Sb, ids: ReadonlyArray<number | null>): Promise<{ projects: Map<number, PoProject>; error: string | null }> {
  const wanted = [...new Set(ids.filter((id): id is number => id != null).map(Number))];
  const read = await chunkIn<PoProject, number>(wanted, (batch, from, to) =>
    sb.schema('public').from('projects').select('id, code, name').in('id', batch).order('id').range(from, to));
  return { projects: new Map(read.data.map((p) => [Number(p.id), p])), error: read.error ? read.error.message : null };
}

type NamesProject = { projectId?: unknown };
/** The projects a new PO's lines name: each line's own, and the one they all name, if they do. */
export type NamedLineProjects = { ok: true; of: (line: NamesProject) => number | null; shared: number | null } | ProjectRefusal;

export async function readNamedLineProjects(sb: Sb, companyId: CompanyId, lines: readonly NamesProject[]): Promise<NamedLineProjects> {
  const asked = [...new Set(lines.map((l) => l.projectId ?? null))];
  const found = await Promise.all(asked.map((raw) => readNamedProject(sb, companyId, raw)));
  const byRaw = new Map<unknown, number | null>();
  for (const [i, named] of found.entries()) {
    if (named.ok) { byRaw.set(asked[i], named.project?.id ?? null); continue; }
    const at = lines.findIndex((l) => (l.projectId ?? null) === asked[i]) + 1;
    return { ...named, body: { ...named.body, reason: `Line ${at}: ${named.body.reason}` } };
  }
  const ids = new Set(byRaw.values());
  return { ok: true, of: (line) => byRaw.get(line.projectId ?? null) ?? null, shared: ids.size === 1 ? [...ids][0] ?? null : null };
}

/** A project moved by hand, as the order's history shows it: nothing when it stays. */
export async function projectChange(sb: Sb, from: number | null, to: PoProject | null): Promise<FieldChange[]> {
  if (from === (to?.id ?? null)) return [];
  const was = await readNamedProject(sb, null, from);
  return [{
    field: 'project',
    from: from == null ? null : poProjectLabel(was.ok && was.project ? was.project : { id: from, code: null, name: null }),
    to: to && poProjectLabel(to),
  }];
}

/** One PO line and the project it is for, by the view's rule: its sales order's, else its production order's, else the
 *  one named on the line, else the PO's. */
export type PoLineProject = {
  po_item_id: string; purchase_order_id: string; line_no: number | null; line_total_sen: number | null;
  project_id: number | null; project_from: 'sales order' | 'production order' | 'line' | 'po' | null;
};

export async function readPoLineProjects(sb: Sb, companyId: CompanyId, poIds: readonly string[]): Promise<{ lines: PoLineProject[]; error: string | null }> {
  if (poIds.length === 0) return { lines: [], error: null };
  const read = await chunkIn<PoLineProject>([...new Set(poIds)], (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('v_po_line_projects')
      .select('po_item_id, purchase_order_id, line_no, line_total_sen, project_id, project_from').in('purchase_order_id', batch), companyId)
      .order('purchase_order_id').order('line_no').order('po_item_id').range(from, to));
  return read.error ? { lines: [], error: read.error.message } : { lines: read.data, error: null };
}

/** How much of a PO is for one project; null when its lines name none. */
export type ProjectShare = { projectId: number | null; sen: number };

/** A PO's lines by project, in the order the projects first appear, without a project it buys only free items for. When
 *  nothing on it is priced each line weighs the same. */
export function sharesOfLines(lines: ReadonlyArray<Pick<PoLineProject, 'project_id' | 'line_total_sen'>>): ProjectShare[] {
  const priced = lines.some((l) => Number(l.line_total_sen ?? 0) > 0);
  const by = new Map<number | null, number>();
  for (const l of lines) {
    const project = l.project_id == null ? null : Number(l.project_id);
    by.set(project, (by.get(project) ?? 0) + (priced ? Number(l.line_total_sen ?? 0) : 1));
  }
  return [...by].map(([projectId, sen]) => ({ projectId, sen })).filter((s) => s.sen > 0);
}

/** Money spent on a PO, put on its projects in proportion to what it buys for each, to the sen; on none when it has none. */
export function spreadOverProjects(totalSen: number, shares: readonly ProjectShare[]): ProjectShare[] {
  if (shares.length < 2) return [{ projectId: shares.at(0)?.projectId ?? null, sen: totalSen }];
  const parts = spreadByWeight(totalSen, shares.map((s) => s.sen));
  return shares.map((s, i) => ({ projectId: s.projectId, sen: parts[i] })).filter((s) => s.sen !== 0);
}

/** What each of these POs buys for each project. One that has no lines yet is for the project on it. */
export async function poProjectShares(sb: Sb, companyId: CompanyId, poIds: readonly string[]): Promise<{ shares: Map<string, ProjectShare[]>; error: string | null }> {
  const shares = new Map<string, ProjectShare[]>();
  const read = await readPoLineProjects(sb, companyId, poIds);
  if (read.error) return { shares, error: read.error };
  const linesOf = new Map<string, PoLineProject[]>();
  for (const l of read.lines) linesOf.set(l.purchase_order_id, [...(linesOf.get(l.purchase_order_id) ?? []), l]);
  for (const [poId, lines] of linesOf) shares.set(poId, sharesOfLines(lines));
  const bare = [...new Set(poIds)].filter((poId) => !linesOf.has(poId));
  if (bare.length === 0) return { shares, error: null };
  const heads = await chunkIn<{ id: string; project_id: number | null }>(bare, (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('purchase_orders').select('id, project_id').in('id', batch), companyId).order('id').range(from, to));
  if (heads.error) return { shares, error: heads.error.message };
  for (const po of heads.data) shares.set(po.id, [{ projectId: po.project_id == null ? null : Number(po.project_id), sen: 1 }]);
  return { shares, error: null };
}

/** The POs that buy for any of these projects: through a line, or on the PO itself while it has no lines. */
export async function poIdsOfProjects(sb: Sb, companyId: CompanyId, projectIds: readonly number[]): Promise<{ ids: string[]; error: string | null }> {
  if (projectIds.length === 0) return { ids: [], error: null };
  const wanted = [...new Set(projectIds)];
  const [byLine, byHead] = await Promise.all([
    chunkIn<{ purchase_order_id: string }, number>(wanted, (batch, from, to) =>
      scopeToCompanyIdOrOpen(sb.from('v_po_line_projects').select('po_item_id, purchase_order_id').in('project_id', batch), companyId).order('po_item_id').range(from, to)),
    chunkIn<{ id: string }, number>(wanted, (batch, from, to) =>
      scopeToCompanyIdOrOpen(sb.from('purchase_orders').select('id').in('project_id', batch), companyId).order('id').range(from, to)),
  ]);
  if (byLine.error) return { ids: [], error: byLine.error.message };
  if (byHead.error) return { ids: [], error: byHead.error.message };
  const ids = new Set(byLine.data.map((l) => l.purchase_order_id));
  /* The PO's own project says nothing about lines that are all for others. */
  const rest = byHead.data.map((po) => po.id).filter((poId) => !ids.has(poId));
  const theirs = await readPoLineProjects(sb, companyId, rest);
  if (theirs.error) return { ids: [], error: theirs.error };
  const withLines = new Set(theirs.lines.map((l) => l.purchase_order_id));
  for (const poId of rest) if (!withLines.has(poId)) ids.add(poId);
  return { ids: [...ids], error: null };
}

/** The project of the sales orders these lines were raised from, or null when none of them has one. */
export async function projectOfSoLines(sb: Sb, companyId: CompanyId, soItemIds: readonly string[]): Promise<{ projectId: number | null; error: string | null }> {
  if (soItemIds.length === 0) return { projectId: null, error: null };
  const lines = await chunkIn<{ doc_no: string | null }>([...new Set(soItemIds)], (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('mfg_sales_order_items').select('id, doc_no').in('id', batch), companyId).order('id').range(from, to));
  if (lines.error) return { projectId: null, error: lines.error.message };
  const docNos = [...new Set(lines.data.map((l) => l.doc_no).filter((d): d is string => !!d))];
  const orders = await chunkIn<{ project_id: number | null }>(docNos, (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('mfg_sales_orders').select('doc_no, project_id').in('doc_no', batch), companyId).order('doc_no').range(from, to));
  if (orders.error) return { projectId: null, error: orders.error.message };
  const found = orders.data.find((o) => o.project_id != null)?.project_id;
  return { projectId: found == null ? null : Number(found), error: null };
}

/** The project a saved PO's own lines give it, and where from: the order a new PO takes it in (its production order
 *  materials' one project on the header, else the line trigger's sales order). */
export async function projectOfPoLines(sb: Sb, companyId: CompanyId, poId: string): Promise<LineProjectRead> {
  const { data, error } = await scopeToCompanyIdOrOpen(
    sb.from('purchase_order_items').select('so_item_id, production_material_id').eq('purchase_order_id', poId), companyId);
  if (error) return { ok: false, reason: error.message };
  const lines = data as Array<{ so_item_id: string | null; production_material_id: string | null }>;

  const materialLines = lines.map((l) => ({ productionMaterialId: l.production_material_id }));
  const bought = await loadMaterialsForLines(sb, companyId ?? null, materialLines);
  if (bought.error) return { ok: false, reason: bought.error };
  const shared = singleMaterialProject(materialLines, bought.materials);
  if (shared != null) return { ok: true, projectId: shared, from: 'production order' };

  const so = await projectOfSoLines(sb, companyId, lines.map((l) => l.so_item_id).filter((id): id is string => !!id));
  if (so.error) return { ok: false, reason: so.error };
  return { ok: true, projectId: so.projectId, from: so.projectId == null ? null : 'sales order' };
}

/** Moves a PO to another project (or to none). What took its project from the PO goes with it: the lines that are for the
 *  project it leaves (one named for another project stays), its goods receipts and an in-house PO's production order, but
 *  not a receipt signed on site, which is at that project. They are moved first, so a save that fails half way is put
 *  right by saving again. */
export async function movePoToProject(sb: Sb, companyId: number, poId: string, from: number | null, to: number | null): Promise<{ error: string | null }> {
  const receipts = sb.from('grns').update({ project_id: to }).eq('purchase_order_id', poId).eq('company_id', companyId).eq('received_at_site', false);
  const { error: receiptError } = await (from == null ? receipts.is('project_id', null) : receipts.eq('project_id', from));
  if (receiptError) return { error: receiptError.message };
  const production = sb.from('production_orders').update({ project_id: to }).eq('source_po_id', poId).eq('company_id', companyId);
  const { error: productionError } = await (from == null ? production.is('project_id', null) : production.eq('project_id', from));
  if (productionError) return { error: productionError.message };
  if (from != null) {
    const { error: lineError } = await sb.from('purchase_order_items').update({ project_id: null })
      .eq('purchase_order_id', poId).eq('company_id', companyId).eq('project_id', from);
    if (lineError) return { error: lineError.message };
  }
  const { error } = await sb.from('purchase_orders').update({ project_id: to, updated_at: new Date().toISOString() }).eq('id', poId).eq('company_id', companyId);
  return { error: error ? error.message : null };
}
