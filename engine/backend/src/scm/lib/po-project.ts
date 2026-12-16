/* A purchase order's project (scm.purchase_orders.project_id).
 *
 * A PO raised from a sales order or a production order takes its project from there (migration 0116's line trigger;
 * singleMaterialProject for a production order's materials). One raised by hand names it on the form (finance, 14 Dec
 * 2026, from a petty cash receipt; chew, 16 Dec 2026, any PO raised by hand) and can name or change it once saved
 * (routes/po-project.ts).
 *
 * The project the lines come from always wins: the project's own page finds such a PO through its lines
 * (services/renovation/documents.ts POS), so naming another one by hand would show one purchase on two projects. */
import type { Variables } from '../env';
import { scopeToCompanyIdOrOpen } from './companyScope';
import { chunkIn } from './paginate-all';
import { loadMaterialsForLines, singleMaterialProject } from './renovation-po-material-lines';

type Sb = Variables['supabase'];
type CompanyId = number | null | undefined;

export type PoProject = { id: number; code: string | null; name: string | null };
/** The project a request names; `null` when it names none. */
export type NamedProject =
  | { ok: true; project: PoProject | null }
  | { ok: false; status: 400 | 500; body: { error: string; reason: string } };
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

/** Moves a PO to another project (or to none). What took its project from the PO goes with it: its goods receipts and an
 *  in-house PO's production order, but not a receipt signed on site, which is at that project. They are moved first, so
 *  a save that fails half way is put right by saving again. */
export async function movePoToProject(sb: Sb, companyId: number, poId: string, from: number | null, to: number | null): Promise<{ error: string | null }> {
  const receipts = sb.from('grns').update({ project_id: to }).eq('purchase_order_id', poId).eq('company_id', companyId).eq('received_at_site', false);
  const { error: receiptError } = await (from == null ? receipts.is('project_id', null) : receipts.eq('project_id', from));
  if (receiptError) return { error: receiptError.message };
  const production = sb.from('production_orders').update({ project_id: to }).eq('source_po_id', poId).eq('company_id', companyId);
  const { error: productionError } = await (from == null ? production.is('project_id', null) : production.eq('project_id', from));
  if (productionError) return { error: productionError.message };
  const { error } = await sb.from('purchase_orders').update({ project_id: to, updated_at: new Date().toISOString() }).eq('id', poId).eq('company_id', companyId);
  return { error: error ? error.message : null };
}
