import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Env, Variables } from '../env';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;
import {
  activeCompanyId,
  requireActiveCompanyId,
  scopeToCompanyId,
  scopeToAllowedCompanies,
  NOT_THIS_COMPANY,
} from '../lib/companyScope';
import {
  partyTypeFor, emptySnapshot, snapshotFromSo, snapshotFromSupplier,
  snapshotFromProject, snapshotFromAssr, snapshotFromWarehouse, snapshotFromWorkshop,
  snapshotFromWorkshopName, type DpJobType, type DpPartySnapshot,
} from '../lib/dp-party';
import { assertTripInAllowedCompanies } from '../lib/ref-in-company';
import { mintNextDpNo, plateForLorry } from '../lib/dp-no-mint';
import { dateOrNull, coerceEmptyDates } from '../lib/date-coerce';
import { zodValidationFailedBody } from '../lib/form-problems';
import { dpLorryBlockReason } from '../lib/dp-lorry-block';
import { normalizePhone } from '../shared/phone';
import {
  resolveDeliveryScope, scopeMatchesAssignment,
  type CrewAssignment, type DeliveryScope,
} from '../lib/deliveryScope';
import { supabaseAuth } from '../middleware/auth';

export const dpOrders = new Hono<{ Bindings: Env; Variables: Variables }>();

dpOrders.use('*', supabaseAuth);

// ── Per-assignee row scope (owner rule, Lim Wei Siang) ──────────────────────
// A Driver / Helper may see and act on ONLY the delivery jobs assigned to them.
// PR #756 gave this treatment to the SO / trip / board rows but deliberately
// left the standalone DP-order surfaces (this router's list + write endpoints)
// unscoped, because this file was being written at the same time. This closes
// that gap by reusing the SAME resolveDeliveryScope / scopeMatchesAssignment
// primitives — no parallel mechanism. A DP order carries no crew of its own; its
// driver/helpers are the crew of the TRIP it was scheduled onto (dp_orders.trip_id
// → trips.driver_id / helper_1_id / helper_2_id), which is exactly how the board's
// applyDeliveryRowScope resolves a DP row. An unscheduled DP order (no trip) has
// no crew, so it never matches a self scope — same as any unassigned board row.

const NOT_YOUR_JOB = 'You can only act on a delivery job assigned to you.';

const EMPTY_CREW: CrewAssignment = { driverIds: [], helperIds: [] };

async function tripCrewByIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  tripIds: Array<string | null | undefined>,
): Promise<Map<string, CrewAssignment>> {
  const out = new Map<string, CrewAssignment>();
  const ids = [...new Set(tripIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return out;
  const { data } = await sb.from('trips')
    .select('id, driver_id, helper_1_id, helper_2_id')
    .in('id', ids);
  for (const t of (data ?? []) as Array<Record<string, unknown>>) {
    const id = String(t.id ?? '');
    if (!id) continue;
    out.set(id, {
      driverIds: [(t.driverId ?? t.driver_id) as string | null],
      helperIds: [(t.helper1Id ?? t.helper_1_id) as string | null, (t.helper2Id ?? t.helper_2_id) as string | null],
    });
  }
  return out;
}

export interface DpRowLike { trip_id?: string | null; tripId?: string | null }

export function filterDpOrdersByScope<T extends DpRowLike>(
  scope: DeliveryScope,
  rows: T[],
  tripCrewById: Map<string, CrewAssignment>,
): T[] {
  if (scope.mode === 'all') return rows;
  return rows.filter((r) => {
    const tid = (r.trip_id ?? r.tripId) ?? null;
    const crew = (tid && tripCrewById.get(String(tid))) || EMPTY_CREW;
    return scopeMatchesAssignment(scope, crew);
  });
}

/** Write-ownership guard for the single-record write endpoints: a self-scoped
 *  caller may act on a DP order ONLY when its trip crew is theirs. Returns a 403
 *  Response to short-circuit, or null to proceed. Fails OPEN (null) for an `all`
 *  scope and for a row that does not exist (the handler's own not-found path then
 *  answers) — belt-and-braces on top of the area guard, which already needs
 *  `edit` on scm.transportation to reach any of these at all. */
async function denyIfNotOwnDpJob(
  c: Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  id: string,
): Promise<Response | null> {
  const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));
  if (scope.mode === 'all') return null;
  const { data } = await sb.from('dp_orders').select('trip_id').eq('id', id).maybeSingle();
  if (!data) return null;
  const tid = ((data as DpRowLike).trip_id ?? (data as DpRowLike).tripId) ?? null;
  const crew = (tid && (await tripCrewByIds(sb, [tid])).get(String(tid))) || EMPTY_CREW;
  if (scopeMatchesAssignment(scope, crew)) return null;
  return c.json({ error: NOT_YOUR_JOB }, 403);
}

const JOB_TYPES = [
  'DELIVERY', 'PICKUP', 'SERVICE', 'SETUP', 'DISMANTLE', 'SUPPLIER_PICKUP', 'INSPECTION',
  'TRANSFER', 'LORRY_SERVICE',
] as const;

const createSchema = z.object({
  jobType: z.enum(JOB_TYPES),
  soDocNo: z.string().optional(),
  doId: z.string().uuid().optional(),
  assrCaseId: z.number().int().optional(),
  supplierId: z.string().uuid().optional(),
  projectId: z.number().int().optional(),
  stockTransferId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  lorryId: z.string().uuid().optional(),
  workshopId: z.string().uuid().optional(),
  workOrderId: z.string().uuid().optional(),
  requestedDate: z.string().optional(),
  remark: z.string().optional(),
  overrides: z.record(z.string(), z.string().nullable()).optional(),
});

async function resolveSnapshot(
  c: Ctx,
  jobType: DpJobType,
  p: z.infer<typeof createSchema>,
): Promise<DpPartySnapshot> {
  const sb = c.get('supabase');
  if (p.soDocNo) {
    const { data } = await sb.from('mfg_sales_orders')
      .select('debtor_name, phone, address1, address2, address3, address4, city, postcode, customer_state')
      .eq('doc_no', p.soDocNo).maybeSingle();
    if (data) return snapshotFromSo(data as Record<string, unknown>);
  }
  if (p.supplierId) {
    const { data } = await sb.from('suppliers')
      .select('name, contact_person, attention, phone, mobile, address, address1, address2, address3, address4, city, postcode, state')
      .eq('id', p.supplierId).maybeSingle();
    if (data) return snapshotFromSupplier(data as Record<string, unknown>);
  }
  if (p.projectId != null) {
    const proj = await c.env.DB.prepare(
      'SELECT venue, venue_address, organizer, state, pic_id FROM projects WHERE id = ?',
    ).bind(p.projectId).first<Record<string, unknown>>();
    if (proj) {
      let picUser: Record<string, unknown> | null = null;
      if (proj.pic_id != null) {
        picUser = await c.env.DB.prepare('SELECT name, phone FROM users WHERE id = ?')
          .bind(proj.pic_id).first<Record<string, unknown>>();
      }
      return snapshotFromProject(proj, picUser);
    }
  }
  if (p.assrCaseId != null) {
    const a = await c.env.DB.prepare(
      'SELECT customer_name, phone, addr1, addr2, addr3, addr4, location FROM assr_cases WHERE id = ?',
    ).bind(p.assrCaseId).first<Record<string, unknown>>();
    if (a) return snapshotFromAssr(a);
  }
  if (p.warehouseId || p.stockTransferId) {
    let warehouseId = p.warehouseId ?? null;
    if (!warehouseId && p.stockTransferId) {
      const { data: tr } = await sb.from('stock_transfers')
        .select('to_warehouse_id').eq('id', p.stockTransferId).maybeSingle();
      warehouseId = (tr as { to_warehouse_id?: string } | null)?.to_warehouse_id ?? null;
    }
    if (warehouseId) {
      const { data } = await sb.from('warehouses')
        .select('code, name, location, city, postcode, state')
        .eq('id', warehouseId).maybeSingle();
      if (data) return snapshotFromWarehouse(data as Record<string, unknown>);
    }
  }
  if (p.workshopId || p.workOrderId) {
    let workshopId = p.workshopId ?? null;
    let workshopText: unknown = null;
    if (!workshopId && p.workOrderId) {
      const { data: wo } = await sb.from('lorry_work_orders')
        .select('workshop_id, workshop').eq('id', p.workOrderId).maybeSingle();
      const row = wo as { workshop_id?: string | null; workshop?: string | null } | null;
      workshopId = row?.workshop_id ?? null;
      workshopText = row?.workshop ?? null;
    }
    if (workshopId) {
      const { data } = await sb.from('workshops')
        .select('code, name, contact_name, contact_phone, office_phone, address')
        .eq('id', workshopId).maybeSingle();
      if (data) return snapshotFromWorkshop(data as Record<string, unknown>);
    }
    if (workshopText) return snapshotFromWorkshopName(workshopText);
  }
  return emptySnapshot(jobType);
}

dpOrders.post('/', async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return c.json(zodValidationFailedBody(parsed.error), 400);
  const p = parsed.data;
  const jobType = p.jobType as DpJobType;

  const snap = await resolveSnapshot(c, jobType, p);
  const merged: Record<string, unknown> = { ...snap };
  for (const [k, v] of Object.entries(p.overrides ?? {})) {
    if (k in merged) merged[k] = v;
  }

  const sb = c.get('supabase');
  const user = c.get('user') as { id?: string } | null;
  const insert = {
    company_id: activeCompanyId(c) ?? null,
    dp_no: null,
    job_type: jobType,
    party_type: partyTypeFor(jobType),
    so_doc_no: p.soDocNo ?? null,
    do_id: p.doId ?? null,
    assr_case_id: p.assrCaseId ?? null,
    supplier_id: p.supplierId ?? null,
    project_id: p.projectId ?? null,
    stock_transfer_id: p.stockTransferId ?? null,
    warehouse_id: p.warehouseId ?? null,
    lorry_id: p.lorryId ?? null,
    workshop_id: p.workshopId ?? null,
    work_order_id: p.workOrderId ?? null,
    party_name: merged.party_name ?? null,
    contact_name: merged.contact_name ?? null,
    contact_phone: normDpPhone(merged.contact_phone),
    address1: merged.address1 ?? null, address2: merged.address2 ?? null,
    address3: merged.address3 ?? null, address4: merged.address4 ?? null,
    city: merged.city ?? null, postcode: merged.postcode ?? null, state: merged.state ?? null,
    requested_date: dateOrNull(p.requestedDate),
    status: 'PENDING_SCHEDULE',
    remark: p.remark ?? null,
    created_by: user?.id ?? null,
  };
  const { data, error } = await sb.from('dp_orders').insert(insert).select('*').maybeSingle();
  if (error) return c.json({ error: 'create_failed', reason: error.message }, 500);
  return c.json({ dpOrder: data }, 201);
});

/* ── GET /api/scm/dp-orders — list ──────────────────────────────────────────
   Cross-company VIEW module (see the module header): widen to the caller's
   allowed set via scopeToAllowedCompanies rather than a manual per-active-
   company filter. Owner audit 2026-07-22: the previous
   `if (companyId != null) …` was FAIL-OPEN on cold-start (unresolved company)
   which would leak every company's dp_orders to any caller during a brief
   pre-migration / master-blip window. scopeToAllowedCompanies handles the
   three-state gate correctly (unresolved → degrade to no predicate for
   single-company installs; restricted-to-nothing → empty). */
dpOrders.get('/', async (c) => {
  const sb = c.get('supabase');
  const status = c.req.query('status');
  let q = sb.from('dp_orders').select('*').order('created_at', { ascending: false }).limit(500);
  if (status) q = q.eq('status', status);
  q = scopeToAllowedCompanies(q, c);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));
  const rows = (data ?? []) as Array<Record<string, unknown> & DpRowLike>;

  {
    const docNos = [...new Set(rows
      .map((r) => ((r.soDocNo ?? r.so_doc_no) as string | null) ?? null)
      .filter((x): x is string => !!x))];
    const soByDoc = new Map<string, Record<string, unknown>>();
    if (docNos.length > 0) {
      const { data: soRows, error: soErr } = await sb.from('mfg_sales_orders')
        .select('doc_no, agent, salesperson_id, venue, processing_date, local_total_sen')
        .in('doc_no', docNos);
      if (soErr) {
        console.error('[dp-orders] sales-context SO read failed; so_* fields degrade to null:', soErr.message);
      }
      for (const s of (soRows ?? []) as Array<Record<string, unknown>>) {
        const doc = String(s.docNo ?? s.doc_no ?? '');
        if (doc) soByDoc.set(doc, s);
      }
    }
    for (const r of rows) {
      const s = soByDoc.get(String((r.soDocNo ?? r.so_doc_no) ?? ''));
      r.so_agent = (s?.agent as string | null) ?? null;
      r.so_salesperson_id = ((s?.salespersonId ?? s?.salesperson_id) as string | null) ?? null;
      r.so_venue = (s?.venue as string | null) ?? null;
      r.so_processing_date = ((s?.processingDate ?? s?.processing_date) as string | null) ?? null;
      r.so_total_sen = s ? Number((s.localTotalSen ?? s.local_total_sen) ?? 0) : null;
    }
  }
  {
    const projectIds = [...new Set(rows.map((r) => Number(r.project_id)).filter(Boolean))];
    if (projectIds.length > 0) {
      const { data: projects, error: projectErr } = await sb.schema('public').from('projects').select('id, code, name').in('id', projectIds);
      if (projectErr) console.error('[dp-orders] project read failed; Source shows the project id only:', projectErr.message);
      const labels = new Map(((projects ?? []) as Array<{ id: number; code: string | null; name: string | null }>)
        .map((project) => [Number(project.id), [project.code, project.name].filter(Boolean).join(' · ')]));
      for (const r of rows) r.project_label = labels.get(Number(r.project_id)) || null;
    }
  }
  if (scope.mode === 'all') return c.json({ dpOrders: rows });
  const tripCrew = await tripCrewByIds(sb, rows.map((r) => (r.trip_id ?? r.tripId) ?? null));
  return c.json({ dpOrders: filterDpOrdersByScope(scope, rows, tripCrew) });
});

const patchSchema = z.object({
  partyName: z.string().nullable().optional(),
  contactName: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  address1: z.string().nullable().optional(),
  address2: z.string().nullable().optional(),
  address3: z.string().nullable().optional(),
  address4: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  postcode: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  requestedDate: z.string().nullable().optional(),
  remark: z.string().nullable().optional(),
});

const normDpPhone = (v: unknown): string | null => {
  const s = v == null ? '' : String(v).trim();
  if (!s) return null;
  return normalizePhone(s) ?? s;
};

const PATCH_COLS: Record<keyof z.infer<typeof patchSchema>, string> = {
  partyName: 'party_name', contactName: 'contact_name', contactPhone: 'contact_phone',
  address1: 'address1', address2: 'address2', address3: 'address3', address4: 'address4',
  city: 'city', postcode: 'postcode', state: 'state',
  requestedDate: 'requested_date', remark: 'remark',
};

dpOrders.patch('/:id', async (c) => {
  const id = c.req.param('id');
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return c.json(zodValidationFailedBody(parsed.error), 400);

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [k, col] of Object.entries(PATCH_COLS)) {
    const v = (parsed.data as Record<string, unknown>)[k];
    if (v !== undefined) updates[col] = v;
  }
  if (updates.contact_phone !== undefined) updates.contact_phone = normDpPhone(updates.contact_phone);
  coerceEmptyDates(updates);
  if (Object.keys(updates).length === 1) return c.json({ error: 'no_changes' }, 400);

  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const denied = await denyIfNotOwnDpJob(c, sb, id);
  if (denied) return denied;
  const { data, error } = await scopeToCompanyId(
    sb.from('dp_orders').update(updates).eq('id', id).eq('status', 'PENDING_SCHEDULE'),
    co.companyId,
  ).select('*').maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) {
    return c.json({ error: 'not_editable', message: 'Only a job that is still pending schedule can be edited. Cancel it and raise a new one.' }, 409);
  }
  return c.json({ dpOrder: data });
});

dpOrders.post('/:id/cancel', async (c) => {
  const id = c.req.param('id');
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const denied = await denyIfNotOwnDpJob(c, sb, id);
  if (denied) return denied;

  const { data, error } = await scopeToCompanyId(
    sb.from('dp_orders')
      .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
      .eq('id', id).neq('status', 'CANCELLED'),
    co.companyId,
  ).select('*').maybeSingle();
  if (error) return c.json({ error: 'cancel_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_found_or_already_cancelled' }, 409);

  let stopRemoved: { removed: boolean; failed: boolean; reason?: string } = { removed: false, failed: false };
  const stopId = (data as { trip_stop_id?: string | null }).trip_stop_id ?? null;
  if (stopId) {
    try {
      // trip_stops is the CROSS-COMPANY shared queue, so its predicate is the
      // allowed set (same rule as trips.ts) — not "no predicate at all".
      const del = await scopeToAllowedCompanies(sb.from('trip_stops').delete().eq('id', stopId), c);
      stopRemoved = del.error
        ? { removed: false, failed: true, reason: del.error.message }
        : { removed: true, failed: false };
    } catch (e) {
      stopRemoved = { removed: false, failed: true, reason: String((e as Error)?.message ?? e).slice(0, 140) };
    }
  }

  let lorryUnblocked: { removed: boolean; failed: boolean; reason?: string } = { removed: false, failed: false };
  const dc = data as Record<string, unknown>;
  const cancelledLorryId = (dc.lorry_id ?? (dc as { lorryId?: string | null }).lorryId) as string | null ?? null;
  const cancelledDpNo = (dc.dp_no ?? (dc as { dpNo?: string | null }).dpNo) as string | null ?? null;
  if (String(dc.job_type ?? '') === 'LORRY_SERVICE' && cancelledLorryId && cancelledDpNo) {
    try {
      const del = await sb.from('lorry_maintenance').delete()
        .eq('lorry_id', cancelledLorryId)
        .eq('reason', dpLorryBlockReason(cancelledDpNo));
      lorryUnblocked = del.error
        ? { removed: false, failed: true, reason: del.error.message }
        : { removed: true, failed: false };
    } catch (e) {
      lorryUnblocked = { removed: false, failed: true, reason: String((e as Error)?.message ?? e).slice(0, 140) };
    }
  }
  return c.json({ dpOrder: data, stopRemoved, lorryUnblocked });
});

const scheduleSchema = z.object({
  lorryId: z.string().uuid(),
  tripDate: z.string(),
  tripId: z.string().uuid().optional(),
});

dpOrders.post('/:id/schedule', async (c) => {
  const id = c.req.param('id');
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) return c.json(zodValidationFailedBody(parsed.error), 400);
  const p = parsed.data;
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const denied = await denyIfNotOwnDpJob(c, sb, id);
  if (denied) return denied;

  /* THE TRIP IS A BODY FIELD. The dp_order itself is proved ours above, but
     `p.tripId` was used unchecked to read the trip's stops and then to INSERT a
     trip_stop stamped with OUR company_id — putting our job on the other
     company's driver route, as a row their own scoped reads cannot explain.
     Trips are the cross-company shared queue, so the predicate is the caller's
     ALLOWED set, not the active company (trips.ts:423 reads them the same way).
     See lib/ref-in-company.ts. Before the dp_no is minted, so a bad trip id
     never burns a number. */
  const tripCheck = await assertTripInAllowedCompanies(sb, p.tripId ?? null, c);
  if (!tripCheck.ok) return c.json(tripCheck.body, tripCheck.status);

  const plate = await plateForLorry(sb, p.lorryId);
  if (!plate) return c.json({ error: 'lorry_not_found' }, 404);

  const dpNo = await mintNextDpNo(sb, { tripDate: p.tripDate, plate });
  if (!dpNo) {
    return c.json({
      error: 'dp_no_unavailable',
      reason: 'could not read the DP number registry, so a number could not be issued safely — nothing was scheduled',
    }, 503);
  }

  const { data, error } = await scopeToCompanyId(
    sb.from('dp_orders')
      .update({ dp_no: dpNo, trip_id: p.tripId ?? null, status: 'SCHEDULED', updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'PENDING_SCHEDULE'),
    co.companyId,
  ).select('*').maybeSingle();
  if (error) return c.json({ error: 'schedule_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_pending', reason: 'DP order is not pending schedule (already scheduled or gone)' }, 409);

  let tripStop: { id: string | null; failed: boolean; reason?: string } = { id: null, failed: false };
  if (p.tripId) {
    try {
      const d = data as Record<string, unknown>;
      const stops = await sb.from('trip_stops').select('stop_no').eq('trip_id', p.tripId);
      const nextStopNo = ((stops.data ?? []) as Array<{ stop_no?: number }>)
        .reduce((m, r) => Math.max(m, Number(r.stop_no ?? 0)), 0) + 1;
      const address = [d.address1, d.address2, d.address3, d.address4, d.city, d.postcode, d.state]
        .filter(Boolean).join(', ') || null;
      const ins = await sb.from('trip_stops').insert({
        company_id: activeCompanyId(c) ?? null,
        trip_id: p.tripId,
        stop_no: nextStopNo,
        stop_type: d.job_type,
        customer_name: (d.party_name as string | null) ?? null,
        address,
        revenue_sen: 0,
        dp_no: dpNo,
      }).select('id').maybeSingle();
      const stopId = (ins.data as { id?: string } | null)?.id ?? null;
      if (ins.error || !stopId) {
        tripStop = { id: null, failed: true, reason: ins.error?.message ?? 'trip_stop insert returned no row' };
      } else {
        await sb.from('dp_orders').update({ trip_stop_id: stopId }).eq('id', id);
        tripStop = { id: stopId, failed: false };
      }
    } catch (e) {
      tripStop = { id: null, failed: true, reason: `trip_stop wiring failed: ${String((e as Error)?.message ?? e).slice(0, 140)}` };
    }
  }

  let lorryBlocked: { blocked: boolean; failed: boolean; reason?: string } = { blocked: false, failed: false };
  const d0 = data as Record<string, unknown>;
  const subjectLorryId = (d0.lorry_id ?? (d0 as { lorryId?: string | null }).lorryId) as string | null ?? null;
  if (String(d0.job_type ?? '') === 'LORRY_SERVICE' && subjectLorryId) {
    try {
      const user = c.get('user') as { id?: string } | null;
      const ins = await sb.from('lorry_maintenance').insert({
        company_id: activeCompanyId(c) ?? null,
        lorry_id: subjectLorryId,
        unavailable_from: p.tripDate,
        unavailable_to: p.tripDate,
        reason: dpLorryBlockReason(dpNo),
        created_by: user?.id ?? null,
      });
      lorryBlocked = ins.error
        ? { blocked: false, failed: true, reason: ins.error.message }
        : { blocked: true, failed: false };
    } catch (e) {
      lorryBlocked = { blocked: false, failed: true, reason: String((e as Error)?.message ?? e).slice(0, 140) };
    }
  }
  return c.json({ dpOrder: data, dp_no: dpNo, tripStop, lorryBlocked });
});

export default dpOrders;
