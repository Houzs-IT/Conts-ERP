/* The project of a purchase order raised by hand (chew, 16 Dec 2026: "开manual po的时候要可以连接project"), and of each of
 * its lines (chew, the same day: "per item line 可能多个project呢？"; lib/po-project.ts).
 *
 *   GET /mfg-purchase-orders/project-options               the projects to choose from
 *   GET /mfg-purchase-orders/:id/project                   the PO's project, the order its lines take it from, if any,
 *                                                          and the project each line is for
 *   PUT /mfg-purchase-orders/:id/project                   { projectId } chooses it, changes it, or null clears it
 *   PUT /mfg-purchase-orders/:id/items/:itemId/project     the same for one line; null has it follow the PO again
 *
 * A project can be changed at any time, received or not: the line editor closes once a goods receipt exists, and the
 * project of a purchase is often put right after that. The claims on the PO that nobody pays yet go with it
 * (conts/claims-follow-po.ts).
 *
 * Mounted on the /mfg-purchase-orders prefix, ahead of the main router's `/:id`, so it rides the Purchase Orders area
 * guard: the same list under /accounting needs the Ledger, which a purchaser does not hold. Its own file because the PO
 * router is at its size ceiling. */
import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { noteWithClaims, savePoWithClaims, type PoSave } from '../../conts/claims-follow-po';
import { listProjectsHandler } from '../../conts/project-limit-routes';
import { supabaseAuth } from '../middleware/auth';
import { poRevisedDocumentsHandler } from '../../conts/request-revision-pos';
import { NOT_THIS_COMPANY, requireActiveCompanyId, scopeToCompanyId } from '../lib/companyScope';
import { assertAuditWritable, auditUnavailableBody, recordEntityAudit } from '../lib/entity-audit';
import { movePoToProject, projectChange, projectOfPoLines, projectsById, readNamedProject, readPoLineProjects, type PoProject } from '../lib/po-project';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;
export const poProject = new Hono<{ Bindings: Env; Variables: Variables }>();
poProject.use('*', supabaseAuth);
/* A supplier's revised quotation or invoice on a PO (conts/request-revision-pos.ts), before any /:id. */
poProject.get('/revised-documents', poRevisedDocumentsHandler);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PoRow = { id: string; po_number: string; status: string; project_id: number | null };
type Found = { ok: true; companyId: number; po: PoRow } | { ok: false; res: Response };

/** The PO the request is about, when it is this company's. */
async function findPo(c: Ctx): Promise<Found> {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return { ok: false, res: c.json(co.refusal, 409) };
  const id = c.req.param('id') ?? '';
  if (!UUID.test(id)) return { ok: false, res: c.json(NOT_THIS_COMPANY, 404) };
  const { data, error } = await scopeToCompanyId(
    c.get('supabase').from('purchase_orders').select('id, po_number, status, project_id').eq('id', id), co.companyId).maybeSingle();
  if (error) return { ok: false, res: c.json({ error: 'load_failed', reason: error.message }, 500) };
  return data ? { ok: true, companyId: co.companyId, po: data as PoRow } : { ok: false, res: c.json(NOT_THIS_COMPANY, 404) };
}

/** A change of project: the PO, and the project the request names, which must be one of this company's. */
async function findChange(c: Ctx): Promise<(Found & { ok: true; wanted: PoProject | null }) | { ok: false; res: Response }> {
  let body: { projectId?: unknown };
  try { body = await c.req.json(); } catch { return { ok: false, res: c.json({ error: 'invalid_json' }, 400) }; }
  if (body.projectId === undefined) return { ok: false, res: c.json({ error: 'bad_project', reason: 'Choose a project, or none.' }, 400) };
  const found = await findPo(c);
  if (!found.ok) return found;
  if (found.po.status === 'CANCELLED') return { ok: false, res: c.json({ error: 'po_cancelled', message: 'This PO is cancelled, so its project cannot be changed.' }, 409) };
  const wanted = await readNamedProject(c.get('supabase'), found.companyId, body.projectId);
  return wanted.ok ? { ...found, wanted: wanted.project } : { ok: false, res: c.json(wanted.body, wanted.status) };
}

/** Saves a change and writes it in the PO's history; refused while the history cannot be written. */
async function saveChange(c: Ctx, { companyId, po }: { companyId: number; po: PoRow }, from: number | null, to: PoProject | null, note: string | undefined, save: PoSave): Promise<Response> {
  const sb = c.get('supabase');
  const fieldChanges = await projectChange(sb, from, to);
  const audit = { entityType: 'PURCHASE_ORDER', entityId: po.id, action: 'UPDATE', companyId } as const;
  if (!(await assertAuditWritable(sb, audit)).ok) return c.json(auditUnavailableBody(), 409);
  const saved = await savePoWithClaims(c, companyId, po.id, save);
  if (saved.error) return c.json({ error: 'save_failed', reason: saved.error.message }, 500);
  await recordEntityAudit(sb, { ...audit, entityDocNo: po.po_number, actor: c.get('houzsUser'), statusSnapshot: po.status, fieldChanges, note: noteWithClaims(note, saved.claims) });
  return c.json({ project: to });
}

poProject.get('/project-options', listProjectsHandler);

poProject.get('/:id/project', async (c) => {
  const found = await findPo(c);
  if (!found.ok) return found.res;
  const { companyId, po } = found;
  const sb = c.get('supabase');
  const [given, read] = await Promise.all([projectOfPoLines(sb, companyId, po.id), readPoLineProjects(sb, companyId, [po.id])]);
  if (!given.ok) return c.json({ error: 'load_failed', reason: given.reason }, 500);
  if (read.error) return c.json({ error: 'load_failed', reason: read.error }, 500);
  const named = await projectsById(sb, [po.project_id, ...read.lines.map((l) => l.project_id)]);
  if (named.error) return c.json({ error: 'load_failed', reason: named.error }, 500);
  const projectOf = (id: number | null) => (id == null ? null : named.projects.get(Number(id)) ?? null);
  /* A PO saved before its order had a project holds none yet: the page offers the choice, and the save only takes that
     order's project. */
  return c.json({
    project: projectOf(po.project_id),
    from: po.project_id == null ? null : given.from,
    lines: read.lines.map((l) => ({ itemId: l.po_item_id, project: projectOf(l.project_id), from: l.project_from, sen: Number(l.line_total_sen ?? 0) })),
  });
});

poProject.put('/:id/project', async (c) => {
  const asked = await findChange(c);
  if (!asked.ok) return asked.res;
  const { companyId, po, wanted } = asked;
  const sb = c.get('supabase');
  const from = po.project_id == null ? null : Number(po.project_id);
  const to = wanted?.id ?? null;
  if (to === from) return c.json({ project: wanted });
  const lines = await projectOfPoLines(sb, companyId, po.id);
  if (!lines.ok) return c.json({ error: 'load_failed', reason: lines.reason }, 500);
  if (lines.from && to !== lines.projectId) return c.json({ error: 'project_from_lines', message: `This PO was raised from a ${lines.from}, so it keeps that order's project.` }, 409);
  return saveChange(c, asked, from, wanted, undefined, (db) => movePoToProject(db, companyId, po.id, from, to));
});

poProject.put('/:id/items/:itemId/project', async (c) => {
  const itemId = c.req.param('itemId');
  if (!UUID.test(itemId)) return c.json(NOT_THIS_COMPANY, 404);
  const asked = await findChange(c);
  if (!asked.ok) return asked.res;
  const { companyId, po, wanted } = asked;
  const sb = c.get('supabase');
  const [line, read] = await Promise.all([
    scopeToCompanyId(sb.from('purchase_order_items').select('id, item_code, project_id').eq('id', itemId).eq('purchase_order_id', po.id), companyId).maybeSingle(),
    readPoLineProjects(sb, companyId, [po.id]),
  ]);
  const failed = line.error?.message ?? read.error;
  if (failed) return c.json({ error: 'load_failed', reason: failed }, 500);
  if (!line.data) return c.json(NOT_THIS_COMPANY, 404);
  const own = line.data as { item_code: string; project_id: number | null };
  const source = read.lines.find((l) => l.po_item_id === itemId)?.project_from;
  if (source === 'sales order' || source === 'production order') return c.json({ error: 'project_from_lines', message: `This line was raised from a ${source}, so it keeps that order's project.` }, 409);
  const from = own.project_id == null ? null : Number(own.project_id);
  const to = wanted?.id ?? null;
  if (to === from) return c.json({ project: wanted });
  return saveChange(c, asked, from, wanted, `Line edited: ${own.item_code}`,
    (db) => scopeToCompanyId(db.from('purchase_order_items').update({ project_id: to }).eq('id', itemId).eq('purchase_order_id', po.id), companyId));
});
