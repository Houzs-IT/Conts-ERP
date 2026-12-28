// ----------------------------------------------------------------------------
// /api/scm/renovation-so-info — the "Order information" block of a sales order
// in renovation mode (owner, 14 Oct 2026; migration 0112).
//
//   GET  /lists               property types + layouts (Project Maintenance), ready flag
//   GET  /projects?q=         renovation projects to put the SO under, with their shared fields
//   GET  /projects/:id        one project's shared fields (prefill when an SO is opened from it)
//   GET  /so/:docNo           an existing SO's order information (the edit form)
//   PUT  /:docNo              save the SO's order information and write it back to its project
//   PUT  /:docNo/rooms        save the SO's room list and its lines' rooms
//   PUT  /:docNo/lines/:itemId/spec   a line's variants and remark (renovation contracts too)
//
// The create path (POST /api/scm/mfg-sales-orders with a `renovation` block) and
// this PUT share applyRenovationSoInfo below. Reads ride the Sales Orders view
// level; the PUT needs Sales Orders edit (area guard in scm/index.ts).
// ----------------------------------------------------------------------------
import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, activeCompanySql } from '../lib/companyScope';
import type { Env, Variables } from '../env';
import type { Db } from '../../services/renovation/load';
import { refreshProjectDates } from '../../services/renovation/projectDates';
import { shareBrandWithProject } from '../../services/renovation/projectBrand';
import {
  propertyColumnsReady,
  readProjectShared,
  readSoShared,
  readPropertyLists,
  readSoRooms,
  renovationMode,
  roomsForCreatedLines,
  writeSoRooms,
  searchProjects,
  writeSoPropertyColumns,
  writeSoToProject,
  type SoShared,
} from '../../services/renovation/customerProperty';
import { bedroomsAsTyped, cleanRoomName, cleanRoomSections, readPropertyInput, renoSoRequiredProblems, type PropertyProblem } from '../shared/renovation-property';
import { canonicalizeVariants } from '../shared/so-variant-rule';
import { buildVariantSummary } from '../shared/variant-summary';
import { variantCategoryOf } from '../lib/renovation-flow-rules';
import { calendarMePersonIds } from '../../services/renovation/calendarItems';
import { isFinanceViewer } from '../../services/pmsAccess';
import type { AuthUser } from '../../services/auth';
import { checkAllowedOptions, loadProductAndModel, variantCheckUnavailableResponse } from '../lib/allowed-options-check';
import { SPEC_LOCKED_ERROR, specLockedMessage } from '../lib/renovation-spec-lock';
import { createStepTimer, serverTimingHeader } from '../lib/step-timer';

type C = Context<{ Bindings: Env; Variables: Variables }>;

export const renovationSoInfo = new Hono<{ Bindings: Env; Variables: Variables }>();
renovationSoInfo.use('*', supabaseAuth);

const dbOf = (c: { env: Env }) => c.env.DB as unknown as Db;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The renovation block a SO form sends (`body.renovation`), read and checked. */
export interface RenovationSoInput {
  projectId: number | null;
  building: string;
  unitNo: string;
  property: ReturnType<typeof readPropertyInput>['value'];
  problems: PropertyProblem[];
  /** The ordered room list; null when the request did not send one (rooms then stay as they are). */
  roomSections: string[] | null;
  /** Saved lines' rooms by item id (the edit form); [] when not sent. */
  itemRooms: Array<{ id: string; room: string }>;
}

export function readRenovationBlock(raw: unknown): RenovationSoInput {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pid = Number(b.projectId);
  const { value, problems } = readPropertyInput(b);
  return {
    projectId: Number.isInteger(pid) && pid > 0 ? pid : null,
    building: str(b.building).slice(0, 120),
    unitNo: str(b.unitNo).slice(0, 40),
    property: value,
    problems,
    roomSections: Array.isArray(b.roomSections) ? cleanRoomSections(b.roomSections) : null,
    itemRooms: b.itemRooms && typeof b.itemRooms === 'object' && !Array.isArray(b.itemRooms)
      ? Object.entries(b.itemRooms as Record<string, unknown>)
        .filter(([id]) => /^[0-9a-f-]{36}$/i.test(id))
        .map(([id, room]) => ({ id, room: cleanRoomName(room) }))
      : [],
  };
}

/** After a create: stamp the rooms the form sent for its lines (body.items[i].room) and the room list. */
export async function stampCreatedRooms(db: Db, docNo: string, sections: string[] | null, bodyItems: unknown): Promise<void> {
  const sent = (Array.isArray(bodyItems) ? bodyItems : [])
    .map((it) => ({ itemCode: String((it as Record<string, unknown>)?.itemCode ?? ''), room: cleanRoomName((it as Record<string, unknown>)?.room) }));
  const inserted = await db.prepare(`SELECT id::text AS id, item_code FROM scm.mfg_sales_order_items WHERE doc_no = ? ORDER BY line_no, created_at`)
    .bind(docNo).all<{ id: string; item_code: string | null }>();
  await writeSoRooms(db, docNo, sections ?? [], roomsForCreatedLines(inserted.results ?? [], sent));
}

/** After a create: the processing date the form sent for each line goes on that line's plan. */
export async function stampCreatedProcessingDates(db: Db, docNo: string, companyId: number, bodyItems: unknown): Promise<void> {
  const sent = (Array.isArray(bodyItems) ? bodyItems : []).map((it) => ({
    itemCode: String((it as Record<string, unknown>)?.itemCode ?? ''),
    date: String((it as Record<string, unknown>)?.lineProcessingDate ?? ''),
  }));
  if (!sent.some((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date))) return;
  const inserted = await db.prepare(`SELECT id::text AS id, item_code FROM scm.mfg_sales_order_items WHERE doc_no = ? ORDER BY line_no, created_at`)
    .bind(docNo).all<{ id: string; item_code: string | null }>();
  const left = [...(inserted.results ?? [])];
  for (const s of sent) {
    const at = left.findIndex((r) => r.item_code === s.itemCode);
    if (at < 0) continue;
    const [row] = left.splice(at, 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) continue;
    await db.prepare(
      `INSERT INTO scm.reno_beta_line_plans (so_item_id, company_id, order_on) VALUES (?::uuid, ?, ?::date)
       ON CONFLICT (so_item_id) DO UPDATE SET order_on = excluded.order_on, updated_at = now(), from_sla = false`,
    ).bind(row!.id, companyId, s.date).run();
  }
}

/** The live sales order a project already has (one project, one order: owner, 5 Nov 2026), null when free. */
export async function projectOrderTaken(db: Db, projectId: number | null, exceptDocNo: string | null = null): Promise<string | null> {
  if (projectId == null) return null;
  const r = await db.prepare(
    `SELECT doc_no FROM scm.mfg_sales_orders WHERE project_id = ? AND status::text <> 'CANCELLED' AND doc_no IS DISTINCT FROM ? LIMIT 1`,
  ).bind(projectId, exceptDocNo).first<{ doc_no: string }>();
  return r?.doc_no ?? null;
}

/** Every reason a renovation SO cannot be saved: invalid values, then the required fields. */
export function renovationSoProblems(input: RenovationSoInput, head: Omit<Parameters<typeof renoSoRequiredProblems>[0], 'property' | 'unitNo'>): PropertyProblem[] {
  const invalid = new Set(input.problems.map((p) => p.field));
  return [...input.problems, ...renoSoRequiredProblems({ ...head, unitNo: input.unitNo, property: input.property }).filter((p) => !invalid.has(p.field))];
}

/** Whether a request may use the renovation block at all: renovation mode and migration 0112 applied. */
export async function renovationSoAvailable(db: Db): Promise<{ ok: true } | { ok: false; status: 409; body: Record<string, unknown> }> {
  if (!(await renovationMode(db))) {
    return { ok: false, status: 409, body: { error: 'not_renovation_mode', message: 'This install does not run renovation projects.' } };
  }
  if (!(await propertyColumnsReady(db))) {
    return { ok: false, status: 409, body: { error: 'property_columns_missing', message: 'The property fields are not in the database yet (migration 0112). Ask the administrator to apply it.' } };
  }
  return { ok: true };
}

/** Stamp the SO's order information and write the shared fields back to its project. */
export async function applyRenovationSoInfo(
  db: Db,
  docNo: string,
  input: RenovationSoInput,
  ctx: { companyId: number; companySql: string; actorId: number; newOrder?: boolean },
): Promise<{ ok: true; projectId: number | null } | { ok: false; status: 404 | 422; body: Record<string, unknown> }> {
  if (input.projectId != null && !(await readProjectShared(db, input.projectId, ctx.companySql))) {
    return { ok: false, status: 422, body: { error: 'project_not_found', message: 'That project does not exist in this company.' } };
  }
  const before = await db.prepare(`SELECT project_id::int AS project_id FROM scm.mfg_sales_orders WHERE doc_no = ?`).bind(docNo).first<{ project_id: number | null }>();
  await writeSoPropertyColumns(db, docNo, input.projectId, { building: input.building, unitNo: input.unitNo, ...input.property });
  /* Picking or changing the project here is the same link the project's "Link existing SO" makes
     (services/renovation/soLink.ts): the same project activity rows, and no step change. */
  const prev = before?.project_id == null ? null : Number(before.project_id);
  if (prev !== input.projectId) {
    if (prev != null) {
      await db.prepare(`INSERT INTO project_activity (project_id, action, from_value, user_id, company_id)
                        SELECT id, 'so_unlinked', ?, ?, company_id FROM projects WHERE id = ? AND project_kind = 'renovation'`)
        .bind(docNo, ctx.actorId, prev).run();
    }
    if (input.projectId != null) {
      await db.prepare(`INSERT INTO project_activity (project_id, action, to_value, user_id, company_id) VALUES (?, 'so_linked', ?, ?, ?)`)
        .bind(input.projectId, docNo, ctx.actorId, ctx.companyId).run();
    }
  }
  if (input.roomSections !== null) await writeSoRooms(db, docNo, input.roomSections, input.itemRooms);
  if (input.projectId != null) {
    /* Every shared field as the SO now holds it (header, address, salesperson, property just stamped). */
    const shared: SoShared | null = await readSoShared(db, docNo);
    if (!shared) return { ok: false, status: 404, body: { error: 'so_not_found' } };
    /* Newly put on this project: the project's values win and the SO takes them; already on it: an edit here is the
       project's edit too (owner, 1 Nov 2026), and every order of the project follows. */
    await writeSoToProject(db, input.projectId, shared, ctx.actorId, ctx.companyId, docNo, { fillOnly: ctx.newOrder === true || prev !== input.projectId });
    await shareBrandWithProject(db, docNo, input.projectId);
  }
  return { ok: true, projectId: input.projectId };
}

renovationSoInfo.get('/lists', async (c: C) => {
  const db = dbOf(c);
  const mode = await renovationMode(db).catch(() => false);
  const ready = mode && (await propertyColumnsReady(db).catch(() => false));
  if (!ready) return c.json({ ready: false, renovationMode: mode, propertyTypes: [], layouts: [] });
  const lists = await readPropertyLists(db, activeCompanySql(c));
  return c.json({ ready: true, renovationMode: true, ...lists });
});

renovationSoInfo.get('/projects', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  return c.json({ data: await searchProjects(db, activeCompanySql(c, 'p.company_id'), str(c.req.query('q'))) });
});

renovationSoInfo.get('/projects/:id', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid_id' }, 400);
  /* The Start / End date the block shows are the project's, kept up to date with its step (migration 0117). */
  await refreshProjectDates(db, id, activeCompanySql(c, 'p.company_id'));
  const p = await readProjectShared(db, id, activeCompanySql(c, 'p.company_id'));
  if (!p) return c.json({ error: 'not_found', message: 'Project not found.' }, 404);
  return c.json({ project: p });
});

renovationSoInfo.get('/so/:docNo', async (c: C) => {
  const db = dbOf(c);
  const routeTimer = createStepTimer('route');
  const avail = await renovationSoAvailable(db);
  routeTimer.lap('available');
  if (!avail.ok) return c.json(avail.body, avail.status);
  const r = await db.prepare(
    `SELECT project_id::int AS project_id, so_kind, branding, (SELECT k.brand_id::int FROM scm.reno_so_contracts k WHERE k.so_doc_no = doc_no) AS contract_brand_id, debtor_name, phone, email, address1, address2, building, unit_no, property_type, layout_label,
            bedrooms, (to_jsonb(mfg_sales_orders) ->> 'bedrooms_text') AS bedrooms_text, bathrooms, built_up_sqft::float8 AS built_up_sqft, land_area_sqft::float8 AS land_area_sqft, land_size
       FROM scm.mfg_sales_orders WHERE doc_no = ?${activeCompanySql(c)}`,
  ).bind(c.req.param('docNo') ?? '').first<Record<string, unknown>>();
  routeTimer.lap('so-row');
  if (!r) return c.json({ error: 'so_not_found' }, 404);
  const t = (v: unknown) => (v == null ? '' : String(v));
  const projectId = r.project_id == null ? null : Number(r.project_id);
  /* project_id on a Houzs order can name an exhibition (its fair): only a renovation project counts here. */
  const project = projectId != null ? await readProjectShared(db, projectId, activeCompanySql(c, 'p.company_id')) : null;
  routeTimer.lap('project');
  const rooms = await readSoRooms(db, c.req.param('docNo') ?? '');
  routeTimer.lap('rooms');
  if (projectId != null) c.executionCtx.waitUntil(refreshProjectDates(db, projectId, activeCompanySql(c, 'p.company_id')));
  c.header('Server-Timing', serverTimingHeader(routeTimer));
  return c.json({
    ...rooms,
    soKind: r.so_kind == null ? null : String(r.so_kind),
    brand: { id: r.contract_brand_id == null ? null : Number(r.contract_brand_id), name: r.branding == null ? null : String(r.branding) },
    info: {
      projectId: project ? project.id : null, customerName: t(r.debtor_name), customerPhone: t(r.phone), customerEmail: t(r.email),
      siteAddress: [t(r.address1), t(r.address2)].filter(Boolean).join('\n'),
      /* The project is the master record: what the order lacks comes from it, so its edit form opens filled in. */
      building: t(r.building) || t(project?.building), unitNo: t(r.unit_no) || t(project?.unitNo),
      propertyType: t(r.property_type) || t(project?.propertyType), layoutLabel: t(r.layout_label) || t(project?.layoutLabel),
      bedrooms: bedroomsAsTyped(r.bedrooms == null ? null : Number(r.bedrooms), r.bedrooms_text) || t(project?.bedroomsText), bathrooms: t(r.bathrooms) || t(project?.bathrooms),
      builtUpSqft: t(r.built_up_sqft) || t(project?.builtUpSqft),
      landAreaSqft: t(r.land_area_sqft) || t(project?.landAreaSqft), landSize: t(r.land_size) || t(project?.landSize),
    },
    project,
  });
});

/** The sales order line ids of a reorder request, in order; anything that is not an id is dropped. */
function lineOrderOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) : [];
}

/** Number the order's lines in this order: line_no (the SO, its PO and print), and on a contract its document lines'
    sort_order too, so the contract page and its PDF show the same order. Lines not named keep their numbers. */
async function writeLineOrder(db: ReturnType<typeof dbOf>, docNo: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const order = JSON.stringify(ids);
  await db.prepare(
    `UPDATE scm.mfg_sales_order_items i SET line_no = x.n::int
       FROM jsonb_array_elements_text(?::text::jsonb) WITH ORDINALITY AS x(id, n)
      WHERE i.id::text = x.id AND i.doc_no = ?`,
  ).bind(order, docNo).run();
  await db.prepare(
    `UPDATE scm.reno_doc_lines l SET sort_order = x.n::int
       FROM jsonb_array_elements_text(?::text::jsonb) WITH ORDINALITY AS x(id, n), scm.reno_doc_sections s
      WHERE l.so_item_id::text = x.id AND l.section_id = s.id AND s.so_doc_no = ?`,
  ).bind(order, docNo).run();
}

/* The rooms alone (the edit form saves them after its lines, when new lines have their ids). */
renovationSoInfo.put('/:docNo/rooms', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  const docNo = c.req.param('docNo') ?? '';
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !Array.isArray(body.roomSections)) return c.json({ error: 'rooms_required', message: 'Send the room list.' }, 400);
  const so = await db.prepare(`SELECT coalesce(so_kind, 'STANDARD') AS so_kind, status::text AS status FROM scm.mfg_sales_orders WHERE doc_no = ?${activeCompanySql(c)}`)
    .bind(docNo).first<{ so_kind: string; status: string }>();
  if (!so) return c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404);
  /* A renovation contract's rooms save too (click sweep F9, 21 Nov 2026): rooms are layout, not money, and Edit SO
     offers to rename, move and delete them on a contract, so refusing here dropped every such change without a word.
     The money side of a contract still moves only through its VO. */
  if (so.status === 'CANCELLED' || so.status === 'CLOSED') return c.json({ error: 'so_closed', message: `Sales order ${docNo} is ${so.status.toLowerCase()}.` }, 409);
  const input = readRenovationBlock(body);
  await writeSoRooms(db, docNo, input.roomSections ?? [], input.itemRooms);
  await writeLineOrder(db, docNo, lineOrderOf(body.itemOrder));
  return c.json({ ok: true, ...(await readSoRooms(db, docNo)) });
});

/* Lines dragged into a new order (owner, 1 Dec 2026: Edit SO and Edit VO). The order is layout like the rooms, not money,
   so it saves directly on any order still open, never as a VO. */
renovationSoInfo.put('/:docNo/line-order', async (c: C) => {
  const db = dbOf(c);
  const docNo = c.req.param('docNo') ?? '';
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const ids = lineOrderOf(body?.itemOrder);
  if (ids.length === 0) return c.json({ error: 'order_required', message: 'Send the lines in their new order.' }, 400);
  const so = await db.prepare(`SELECT status::text AS status FROM scm.mfg_sales_orders WHERE doc_no = ?${activeCompanySql(c)}`).bind(docNo).first<{ status: string }>();
  if (!so) return c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404);
  if (so.status === 'CANCELLED' || so.status === 'CLOSED') return c.json({ error: 'so_closed', message: `Sales order ${docNo} is ${so.status.toLowerCase()}.` }, 409);
  await writeLineOrder(db, docNo, ids);
  return c.json({ ok: true });
});

/* Which brand the order is under (owner, 5 Nov 2026). On a contract the brand also picks its letterhead, so both move. */
renovationSoInfo.put('/:docNo/brand', async (c: C) => {
  const db = dbOf(c);
  const docNo = c.req.param('docNo') ?? '';
  const body = (await c.req.json().catch(() => null)) as { brandId?: unknown } | null;
  const brandId = Number(body?.brandId);
  if (!Number.isInteger(brandId) || brandId <= 0) return c.json({ error: 'brand_required', message: 'Choose a brand.' }, 400);
  const so = await db.prepare(`SELECT status::text AS status FROM scm.mfg_sales_orders WHERE doc_no = ?${activeCompanySql(c)}`).bind(docNo).first<{ status: string }>();
  if (!so) return c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404);
  if (so.status === 'CANCELLED' || so.status === 'CLOSED') return c.json({ error: 'so_closed', message: `Sales order ${docNo} is ${so.status.toLowerCase()}.` }, 409);
  const brand = await db.prepare(`SELECT name FROM public.project_brands WHERE id = ? AND active = 1${activeCompanySql(c)}`).bind(brandId).first<{ name: string }>();
  if (!brand) return c.json({ error: 'brand_not_found', message: 'That brand is not available.' }, 404);
  await db.prepare(
    `WITH k AS (UPDATE scm.reno_so_contracts SET brand_id = ? WHERE so_doc_no = ?)
     UPDATE scm.mfg_sales_orders SET branding = ?, updated_at = now() WHERE doc_no = ?`,
  ).bind(brandId, docNo, brand.name, docNo).run();
  /* The SO and its project carry one brand, each way (owner, 10 Nov 2026). */
  await db.prepare(
    `UPDATE projects SET brand = ?, updated_at = to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      WHERE id = (SELECT project_id FROM scm.mfg_sales_orders WHERE doc_no = ?)`,
  ).bind(brand.name, docNo).run();
  return c.json({ ok: true, brandId, name: brand.name });
});

renovationSoInfo.put('/:docNo', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  const docNo = c.req.param('docNo') ?? '';
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return c.json({ error: 'invalid_json' }, 400);
  const so = await db.prepare(
    `SELECT doc_no, coalesce(so_kind, 'STANDARD') AS so_kind, status::text AS status, debtor_name, phone, address1, company_id::int AS company_id
       FROM scm.mfg_sales_orders WHERE doc_no = ?${activeCompanySql(c)}`,
  ).bind(docNo).first<{ so_kind: string; status: string; debtor_name: string | null; phone: string | null; address1: string | null; company_id: number }>();
  if (!so) return c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404);
  if (so.status === 'CANCELLED' || so.status === 'CLOSED') return c.json({ error: 'so_closed', message: `Sales order ${docNo} is ${so.status.toLowerCase()}.` }, 409);
  /* A renovation contract shares its customer and property with the project both ways like any SO (owner, 1 Nov
     2026: "I change either side"); it only keeps the room sections it was signed with. Refusing the whole block
     made every VO saved from the SO page fail on a contract. */
  const read = readRenovationBlock(body);
  const input = so.so_kind === 'STANDARD' ? read : { ...read, roomSections: null };
  const isPhoneNeverSaved = (so.phone ?? '').trim() === '';
  /* A draft saves with what is known so far: confirming it asks for the rest (lib/renovation-new-order
     draftContractProblems). Only a value that cannot be read stops it. */
  const problems = (so.status === 'DRAFT' ? input.problems : renovationSoProblems(input, { customerName: so.debtor_name ?? '', phone: so.phone ?? '', address1: so.address1 ?? '', isNew: false }))
    .filter((problem) => !(isPhoneNeverSaved && problem.field === 'Phone number'));
  if (problems.length) return c.json({ error: 'validation_failed', problems }, 422);
  const r = await applyRenovationSoInfo(db, docNo, input, {
    companyId: activeCompanyId(c) ?? so.company_id, companySql: activeCompanySql(c, 'p.company_id'),
    actorId: Number(c.get('houzsUser')?.id ?? 0),
  });
  if (!r.ok) return c.json(r.body, r.status);
  return c.json({ ok: true, docNo, projectId: r.projectId });
});

/* A line's variants and remark (owner, 1 Nov 2026: the SO line carries the options its SKU has, picked on the SO).
   A renovation contract changes lines only through a contract VO, which adds or omits lines and never touches the
   options, so this is the one place they are set (the SO page and the project PO tab, both with the SO line's own
   pickers). Money, quantity and SKU never move here. A line a live PO already buys keeps what the supplier was sent:
   on a renovation contract the options save on the line with no VO, the amount did not move (owner, 4 Nov 2026), and
   each PO line is flagged so purchasing tells the supplier; on any other order it goes through the PO amendment. */
renovationSoInfo.put('/:docNo/lines/:itemId/spec', async (c: C) => {
  const db = dbOf(c);
  const docNo = c.req.param('docNo') ?? '';
  const itemId = c.req.param('itemId') ?? '';
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.variants !== 'object' || body.variants === null || Array.isArray(body.variants)) {
    return c.json({ error: 'variants_required', message: 'Send the line options.' }, 400);
  }
  const line = await db.prepare(
    `SELECT i.id::text AS id, i.item_code, i.variants, i.remark, i.company_id::int AS company_id, o.status::text AS status,
            p.category::text AS category, p.sub_category,
            EXISTS (SELECT 1 FROM scm.reno_so_contracts k WHERE k.so_doc_no = o.doc_no) AS contract
       FROM scm.mfg_sales_order_items i
       JOIN scm.mfg_sales_orders o ON o.doc_no = i.doc_no
       LEFT JOIN scm.mfg_products p ON p.code = i.item_code AND p.company_id = o.company_id
      WHERE i.doc_no = ? AND i.id::text = ?${activeCompanySql(c, 'o.company_id')}`,
  ).bind(docNo, itemId).first<{ id: string; item_code: string; variants: unknown; remark: string | null; company_id: number; status: string; category: string | null; sub_category: string | null; contract: boolean }>();
  if (!line) return c.json({ error: 'line_not_found', message: `That line is not on sales order ${docNo}.` }, 404);
  if (line.status === 'CANCELLED' || line.status === 'CLOSED') return c.json({ error: 'so_closed', message: `Sales order ${docNo} is ${line.status.toLowerCase()}.` }, 409);
  const po = await db.prepare(
    `SELECT po.po_number FROM scm.purchase_order_items pi JOIN scm.purchase_orders po ON po.id = pi.purchase_order_id
      WHERE pi.so_item_id::text = ? AND po.status::text NOT IN ('CANCELLED', 'DRAFT') LIMIT 1`,
  ).bind(itemId).first<{ po_number: string }>();
  const group = (variantCategoryOf(line.category, line.sub_category) ?? '').toLowerCase();
  const raw = { ...(body.variants as Record<string, unknown>) };
  delete raw.remark;
  const variants = canonicalizeVariants(group, raw);
  const before = typeof line.variants === 'string' ? JSON.parse(line.variants) as unknown : line.variants;
  const remark = typeof body.remark === 'string' ? body.remark.trim().slice(0, 500) : (line.remark ?? '');
  const sameOptions = JSON.stringify(canonicalizeVariants(group, (before ?? {}) as Record<string, unknown>)) === JSON.stringify(variants);
  if (sameOptions && remark === (line.remark ?? '')) return c.json({ ok: true, changed: false });
  /* The pickers offer only the Maintenance master's options for the SKU's model; the server holds the same line as the
     SO save does, so a value from anywhere else is refused (owner, 3 Nov 2026). A failed catalog read refuses too. */
  if (!sameOptions) {
    const received = await db.prepare(
      `SELECT po.po_number FROM scm.purchase_order_items pi JOIN scm.purchase_orders po ON po.id = pi.purchase_order_id
        WHERE pi.so_item_id::text = ? AND pi.received_qty > 0 AND po.status::text <> 'CANCELLED' LIMIT 1`,
    ).bind(itemId).first<{ po_number: string }>();
    if (received) return c.json({ error: SPEC_LOCKED_ERROR, message: specLockedMessage(line.item_code, received.po_number) }, 409);
    const { product, model, lookupError } = await loadProductAndModel(c.get('supabase'), line.item_code, line.company_id);
    if (lookupError) return c.json(variantCheckUnavailableResponse(lookupError), 409);
    const bad = checkAllowedOptions(product, model, variants as Parameters<typeof checkAllowedOptions>[2]);
    if (bad) return c.json({ ...bad, itemCode: line.item_code }, 400);
  }
  if (po && !sameOptions && !line.contract) {
    return c.json({ error: 'line_on_po', message: `${po.po_number} already buys this line from the supplier. Change its options through that PO's amendment.` }, 409);
  }
  const summary = buildVariantSummary(group, variants) || null;
  await db.prepare(
    `UPDATE scm.mfg_sales_order_items SET variants = ?::text::jsonb, description2 = coalesce(?, description2), remark = nullif(?, '')
      WHERE id::text = ? AND doc_no = ?`,
  ).bind(JSON.stringify(variants), summary, remark, itemId, docNo).run();
  /* An open production order's line shows what to build, so it takes the new options too. */
  if (!sameOptions) await db.prepare(
    `UPDATE scm.production_order_items pi SET variants = ?::text::jsonb, description2 = coalesce(?, pi.description2)
      FROM scm.production_orders o WHERE o.id = pi.production_order_id AND pi.so_item_id::text = ? AND o.status::text NOT IN ('CANCELLED', 'RECEIVED')`,
  ).bind(JSON.stringify(variants), summary, itemId).run();
  await db.prepare(
    `INSERT INTO scm.mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
     VALUES (?, ?, 'UPDATE', ?, ?::text::jsonb, ?, 'renovation', ?)`,
  ).bind(docNo, line.company_id, String(c.get('houzsUser')?.name ?? ''), JSON.stringify([{ field: 'variants', from: before ?? null, to: variants }]),
    line.status, `${line.item_code}: options ${summary ?? 'cleared'}${remark !== (line.remark ?? '') ? `; remark ${remark || 'cleared'}` : ''}`).run();
  let flags = 0;
  if (po && !sameOptions) {
    const flagged = await db.prepare(
      `INSERT INTO scm.reno_po_line_flags (company_id, purchase_order_item_id, so_item_id, action, new_qty, note)
       SELECT ?, pi.id, pi.so_item_id, 'AMEND', pi.qty, ?
         FROM scm.purchase_order_items pi JOIN scm.purchase_orders po ON po.id = pi.purchase_order_id
        WHERE pi.so_item_id::text = ? AND po.status::text NOT IN ('CANCELLED', 'DRAFT')
       RETURNING id`,
    ).bind(line.company_id, `${line.item_code}: options now ${summary ?? 'cleared'}. Tell the supplier.`, itemId).all();
    flags = (flagged.results ?? []).length;
  }
  return c.json({ ok: true, changed: true, variants, summary, flags });
});

/* The designer's buying note on a line (YH, 23 Dec 2026; mig 0531): which colour, which sofa, which light. Purchasing
   reads it where a PO is made and on the PO. The project's designer or a boss writes it, and it locks once a PO buys
   the line, because the supplier was already told what to send. */
renovationSoInfo.put('/:docNo/lines/:itemId/buying-note', async (c: C) => {
  const db = dbOf(c);
  const docNo = c.req.param('docNo') ?? '';
  const itemId = c.req.param('itemId') ?? '';
  const body = (await c.req.json().catch(() => null)) as { note?: unknown } | null;
  if (typeof body?.note !== 'string') return c.json({ error: 'note_required', message: 'Send the buying note.' }, 400);
  const note = body.note.trim();
  if (note.length > 500) return c.json({ error: 'note_too_long', message: 'Keep the buying note within 500 characters.' }, 400);
  const line = await db.prepare(
    `SELECT i.item_code, i.buying_note, i.company_id::int AS company_id, o.status::text AS status,
            pr.designer_person_id::int AS designer_id, dp.name AS designer_name
       FROM scm.mfg_sales_order_items i
       JOIN scm.mfg_sales_orders o ON o.doc_no = i.doc_no
       LEFT JOIN projects pr ON pr.id = o.project_id
       LEFT JOIN project_people dp ON dp.id = pr.designer_person_id
      WHERE i.doc_no = ? AND i.id::text = ?${activeCompanySql(c, 'o.company_id')}`,
  ).bind(docNo, itemId).first<{ item_code: string; buying_note: string; company_id: number; status: string; designer_id: number | null; designer_name: string | null }>();
  if (!line) return c.json({ error: 'line_not_found', message: `That line is not on sales order ${docNo}.` }, 404);
  const me = c.get('houzsUser');
  const myName = String(me?.name ?? '').trim().toLowerCase();
  const boss = isFinanceViewer({ position_name: me?.position_name ?? null, permissions_set: me?.permissions_set } as AuthUser);
  /* A project often still points at the designer's old people row, made before their account (same person, same
     name), so the name counts as well as the account link. */
  const designer = line.designer_id != null && (
    (myName !== '' && myName === String(line.designer_name ?? '').trim().toLowerCase())
    || (await calendarMePersonIds(db, me?.id == null ? null : Number(me.id), me?.email)).includes(line.designer_id));
  if (!boss && !designer) {
    return c.json({ error: 'not_designer', message: `Only the project's designer${line.designer_name ? ` (${line.designer_name})` : ''} or a boss writes the buying note.` }, 403);
  }
  if (note === line.buying_note) return c.json({ ok: true, changed: false });
  const po = await db.prepare(
    `SELECT po.po_number FROM scm.purchase_order_items pi JOIN scm.purchase_orders po ON po.id = pi.purchase_order_id
      WHERE pi.so_item_id::text = ? AND po.status::text <> 'CANCELLED' LIMIT 1`,
  ).bind(itemId).first<{ po_number: string }>();
  if (po) return c.json({ error: 'buying_note_locked', message: `${po.po_number} already buys this line, so its buying note is locked.` }, 409);
  await db.prepare(`UPDATE scm.mfg_sales_order_items SET buying_note = ? WHERE id::text = ? AND doc_no = ?`).bind(note, itemId, docNo).run();
  await db.prepare(
    `INSERT INTO scm.mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
     VALUES (?, ?, 'UPDATE', ?, ?::text::jsonb, ?, 'renovation', ?)`,
  ).bind(docNo, line.company_id, String(me?.name ?? ''), JSON.stringify([{ field: 'buying_note', from: line.buying_note, to: note }]),
    line.status, `${line.item_code}: buying note ${note || 'cleared'}`).run();
  return c.json({ ok: true, changed: true, note });
});

/* ── Attachments on the whole order (owner, 14 Oct 2026; mig 0115 scm.mfg_sales_orders.attachments) ──
   Photos of the site, floor plans, the signed quotation. The files go in the bucket the line photos already
   use (SO_ITEM_PHOTOS), under so-attachments/<doc no>/; the list lives on the order. Images and PDFs, 10 MB. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/i;
export interface SoAttachment { id: string; key: string; name: string; type: string; size: number; at: string; by: string | null }

async function readAttachments(db: Db, docNo: string, companySql: string): Promise<SoAttachment[] | null> {
  const r = await db.prepare(`SELECT attachments FROM scm.mfg_sales_orders WHERE doc_no = ?${companySql}`).bind(docNo).first<{ attachments: unknown }>();
  if (!r) return null;
  const raw = typeof r.attachments === 'string' ? JSON.parse(r.attachments) as unknown : r.attachments;
  return Array.isArray(raw) ? (raw as SoAttachment[]) : [];
}

renovationSoInfo.get('/:docNo/attachments', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  const list = await readAttachments(db, c.req.param('docNo') ?? '', activeCompanySql(c));
  if (!list) return c.json({ error: 'so_not_found' }, 404);
  return c.json({ attachments: list.map(({ key: _key, ...rest }) => rest) });
});

renovationSoInfo.post('/:docNo/attachments', async (c: C) => {
  const db = dbOf(c);
  const avail = await renovationSoAvailable(db);
  if (!avail.ok) return c.json(avail.body, avail.status);
  if (!c.env.SO_ITEM_PHOTOS) return c.json({ error: 'photo_bucket_not_configured' }, 500);
  const docNo = c.req.param('docNo') ?? '';
  const list = await readAttachments(db, docNo, activeCompanySql(c));
  if (!list) return c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404);
  if (list.length >= 50) return c.json({ error: 'too_many', message: 'An order keeps up to 50 attachments.' }, 409);
  let form: Record<string, unknown>;
  try { form = await c.req.parseBody(); } catch { return c.json({ error: 'invalid_multipart' }, 400); }
  const file = form.file as File | undefined;
  if (!file || typeof file === 'string') return c.json({ error: 'file_field_required', message: 'Choose a file.' }, 400);
  if (!ATTACHMENT_TYPES.test(file.type || '')) return c.json({ error: 'invalid_mime', message: 'Attach a photo or a PDF.' }, 400);
  if (file.size > MAX_ATTACHMENT_BYTES) return c.json({ error: 'file_too_large', message: 'The file is over 10 MB.' }, 400);
  const id = crypto.randomUUID();
  const ext = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? (file.type === 'application/pdf' ? 'pdf' : 'jpg')).toLowerCase();
  const key = `so-attachments/${docNo}/${id}.${ext}`;
  const by = String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? '') || null;
  await c.env.SO_ITEM_PHOTOS.put(key, file.stream(), { httpMetadata: { contentType: file.type }, customMetadata: { docNo, uploadedBy: by ?? '' } });
  const item: SoAttachment = { id, key, name: file.name.slice(0, 160) || `attachment.${ext}`, type: file.type, size: file.size, at: new Date().toISOString(), by };
  await db.prepare(`UPDATE scm.mfg_sales_orders SET attachments = attachments || ?::text::jsonb, updated_at = now() WHERE doc_no = ?`)
    .bind(JSON.stringify([item]), docNo).run();
  const { key: _key, ...shown } = item;
  return c.json({ attachment: shown }, 201);
});

renovationSoInfo.get('/:docNo/attachments/:id', async (c: C) => {
  const db = dbOf(c);
  const list = await readAttachments(db, c.req.param('docNo') ?? '', activeCompanySql(c));
  const hit = list?.find((a) => a.id === c.req.param('id'));
  if (!hit) return c.json({ error: 'not_found' }, 404);
  if (!c.env.SO_ITEM_PHOTOS) return c.json({ error: 'photo_bucket_not_configured' }, 500);
  const obj = await c.env.SO_ITEM_PHOTOS.get(hit.key);
  if (!obj) return c.json({ error: 'file_missing' }, 404);
  return new Response(obj.body, { headers: { 'content-type': hit.type, 'content-disposition': `inline; filename="${hit.name.replace(/"/g, '')}"`, 'cache-control': 'private, max-age=300' } });
});

renovationSoInfo.delete('/:docNo/attachments/:id', async (c: C) => {
  const db = dbOf(c);
  const docNo = c.req.param('docNo') ?? '';
  const list = await readAttachments(db, docNo, activeCompanySql(c));
  const hit = list?.find((a) => a.id === c.req.param('id'));
  if (!list || !hit) return c.json({ error: 'not_found' }, 404);
  await db.prepare(`UPDATE scm.mfg_sales_orders SET attachments = ?::text::jsonb, updated_at = now() WHERE doc_no = ?`)
    .bind(JSON.stringify(list.filter((a) => a.id !== hit.id)), docNo).run();
  /* The list no longer names it, so the file goes too; a failed delete leaves an orphan file, never a broken list. */
  try { await c.env.SO_ITEM_PHOTOS?.delete(hit.key); } catch (e) { console.error('[so-attachments] delete failed', e); }
  return c.json({ ok: true });
});
