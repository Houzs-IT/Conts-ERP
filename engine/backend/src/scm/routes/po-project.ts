/* The project of a purchase order raised by hand (chew, 16 Dec 2026: "开manual po的时候要可以连接project"; lib/po-project.ts).
 *
 *   GET /mfg-purchase-orders/project-options    the projects to choose from
 *   GET /mfg-purchase-orders/:id/project        the PO's project, and the order its lines take it from, if any
 *   PUT /mfg-purchase-orders/:id/project        { projectId } chooses it, changes it, or null clears it
 *
 * Mounted on the /mfg-purchase-orders prefix, ahead of the main router's `/:id`, so it rides the Purchase Orders area
 * guard: the same list under /accounting needs the Ledger, which a purchaser does not hold. Its own file because the PO
 * router is at its size ceiling. */
import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { listProjectsHandler } from '../../conts/project-limit-routes';
import { supabaseAuth } from '../middleware/auth';
import { NOT_THIS_COMPANY, requireActiveCompanyId, scopeToCompanyId } from '../lib/companyScope';
import { assertAuditWritable, auditUnavailableBody, recordEntityAudit } from '../lib/entity-audit';
import { movePoToProject, poProjectLabel, projectOfPoLines, readNamedProject } from '../lib/po-project';

export const poProject = new Hono<{ Bindings: Env; Variables: Variables }>();
poProject.use('*', supabaseAuth);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PoRow = { id: string; po_number: string; status: string; project_id: number | null };

const readPo = (sb: Variables['supabase'], companyId: number, id: string) =>
  scopeToCompanyId(sb.from('purchase_orders').select('id, po_number, status, project_id').eq('id', id), companyId).maybeSingle();

poProject.get('/project-options', listProjectsHandler);

poProject.get('/:id/project', async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json(NOT_THIS_COMPANY, 404);
  const sb = c.get('supabase');
  const { data, error } = await readPo(sb, co.companyId, id);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  const po = data as PoRow;
  const [named, lines] = await Promise.all([readNamedProject(sb, null, po.project_id), projectOfPoLines(sb, co.companyId, id)]);
  if (!lines.ok) return c.json({ error: 'load_failed', reason: lines.reason }, 500);
  if (!named.ok && named.status === 500) return c.json(named.body, 500);
  /* A PO saved before its order had a project holds none yet: the page offers the choice, and the save only takes that
     order's project. */
  return c.json({ project: named.ok ? named.project : null, from: po.project_id == null ? null : lines.from });
});

poProject.put('/:id/project', async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json(NOT_THIS_COMPANY, 404);
  let body: { projectId?: unknown };
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (body.projectId === undefined) return c.json({ error: 'bad_project', reason: 'Choose a project, or none.' }, 400);

  const sb = c.get('supabase');
  const { data, error } = await readPo(sb, co.companyId, id);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  const po = data as PoRow;
  if (po.status === 'CANCELLED') return c.json({ error: 'po_cancelled', message: 'This PO is cancelled, so its project cannot be changed.' }, 409);

  const wanted = await readNamedProject(sb, co.companyId, body.projectId);
  if (!wanted.ok) return c.json(wanted.body, wanted.status);
  const from = po.project_id == null ? null : Number(po.project_id);
  const to = wanted.project?.id ?? null;
  if (to === from) return c.json({ project: wanted.project });

  const lines = await projectOfPoLines(sb, co.companyId, id);
  if (!lines.ok) return c.json({ error: 'load_failed', reason: lines.reason }, 500);
  if (lines.from && to !== lines.projectId) return c.json({ error: 'project_from_lines', message: `This PO was raised from a ${lines.from}, so it keeps that order's project.` }, 409);

  const was = await readNamedProject(sb, null, from);
  const audit = { entityType: 'PURCHASE_ORDER', entityId: id, action: 'UPDATE', companyId: co.companyId } as const;
  if (!(await assertAuditWritable(sb, audit)).ok) return c.json(auditUnavailableBody(), 409);
  const moved = await movePoToProject(sb, co.companyId, id, from, to);
  if (moved.error) return c.json({ error: 'save_failed', reason: moved.error }, 500);
  await recordEntityAudit(sb, {
    ...audit,
    entityDocNo: po.po_number,
    actor: c.get('houzsUser'),
    statusSnapshot: po.status,
    fieldChanges: [{
      field: 'project',
      from: from == null ? null : poProjectLabel(was.ok && was.project ? was.project : { id: from, code: null, name: null }),
      to: wanted.project && poProjectLabel(wanted.project),
    }],
  });
  return c.json({ project: wanted.project });
});
