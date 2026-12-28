import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanySql, scopeToCompany, activeCompanyId } from '../lib/companyScope';
import { todayMyt } from '../lib/my-time';
import {
  loadFairsInWindow,
  loadFairsAtVenue,
  loadVenueMaster,
  type FairDb,
} from '../lib/fair-binding';
import { buildFairOptions, isPickableFair } from '../lib/fair-options';
import {
  resolveVenueBinding,
  loadVenueBindingInputs,
  type VenueBindingSb,
} from '../lib/venue-binding';
import { resolveCallerStaffId } from '../lib/salesScope';
import type { Env, Variables } from '../env';

export const mfgSoFairs = new Hono<{ Bindings: Env; Variables: Variables }>();

mfgSoFairs.use('*', supabaseAuth);

function orderDate(raw: string | undefined): string {
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : todayMyt();
}

mfgSoFairs.get('/fair-options', async (c) => {
  const soDate = orderDate(c.req.query('date'));
  const empty = { date: soDate, running: [], earlier: [], venues: [] };
  try {
    const db = c.env.DB as unknown as FairDb;
    const [fairs, venues] = await Promise.all([
      loadFairsInWindow(db, activeCompanySql(c, 'p.company_id'), soDate),
      loadVenueMaster(db, activeCompanySql(c)),
    ]);
    const groups = buildFairOptions(fairs, soDate);
    return c.json({ date: soDate, running: groups.running, earlier: groups.earlier, venues });
  } catch {
    return c.json(empty);
  }
});

const PENDING_COLUMNS =
  'doc_no, so_date, venue, branding, project_id, fair_match, status, local_total_sen, salesperson_id';

const NEEDS_A_PERSON = ['PENDING', 'AMBIGUOUS', 'UNMATCHED'];

mfgSoFairs.get('/fair-pending', async (c) => {
  const sb = c.get('supabase');
  const limitRaw = Number(c.req.query('limit'));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 200;
  try {
    const { data, error } = await scopeToCompany(
      sb
        .from('mfg_sales_orders')
        .select(PENDING_COLUMNS)
        .in('fair_match', NEEDS_A_PERSON)
        .order('so_date', { ascending: false })
        .limit(limit),
      c,
    );
    if (error) return c.json({ error: 'fair_pending_read_failed', rows: [] }, 500);
    return c.json({ rows: data });
  } catch {
    return c.json({ error: 'fair_pending_read_failed', rows: [] }, 500);
  }
});

/**
 * POST /mfg-sales-orders/:docNo/fair   { projectId: number | null }
 *
 * A person settles one order. `projectId: null` clears the link and leaves the
 * order in the pending list — "I do not know either" is a legitimate answer and
 * must not be expressible only by picking a wrong fair.
 *
 * The id IS validated here even though a person chose it: it must belong to this
 * company and its period must contain the order's date. `project_id` carries no
 * company predicate of its own, so this check is the only thing standing between
 * a stale screen and a sale attributed to the other company's exhibition.
 */
mfgSoFairs.post('/:docNo/fair', async (c) => {
  const sb = c.get('supabase');
  const docNo = c.req.param('docNo');
  let body: { projectId?: unknown };
  try {
    body = (await c.req.json()) as { projectId?: unknown };
  } catch {
    return c.json({ error: 'bad_json' }, 400);
  }

  const raw = body.projectId;
  const projectId = raw == null ? null : Number(raw);
  if (projectId != null && !Number.isInteger(projectId)) {
    return c.json({ error: 'bad_project_id' }, 400);
  }

  /* The order first — its own so_date is what the project's period is tested
     against, and reading it under the company predicate also answers "is this
     order mine" before anything is written. */
  const { data: so, error: soErr } = await scopeToCompany(
    sb.from('mfg_sales_orders').select('doc_no, so_date, venue').eq('doc_no', docNo),
    c,
  ).maybeSingle();
  if (soErr) return c.json({ error: 'so_read_failed' }, 500);
  if (!so) return c.json({ error: 'not_found' }, 404);

  const soDate = String((so as Record<string, unknown>).so_date ?? '').slice(0, 10) || todayMyt();

  if (projectId != null) {
    const rows = await c.env.DB.prepare(
      `SELECT p.id AS id, p.venue AS venue, p.organizer AS organizer, p.brand AS brand,
              p.start_date AS startdate, p.end_date AS enddate, p.status AS status
         FROM projects p
        WHERE p.id = ?${activeCompanySql(c, 'p.company_id')}`,
    )
      .bind(projectId)
      .all<Record<string, unknown>>();
    const row = rows.results[0] as Record<string, unknown> | undefined;
    if (!row) return c.json({ error: 'fair_not_found' }, 404);
    const fair = {
      projectId,
      venue: (row.venue as string | null) ?? null,
      organizer: (row.organizer as string | null) ?? null,
      brand: (row.brand as string | null) ?? null,
      startDate: ((row.startdate ?? row.start_date) as string | null) ?? null,
      endDate: ((row.enddate ?? row.end_date) as string | null) ?? null,
      status: (row.status as string | null) ?? null,
    };
    if (!isPickableFair(fair)) return c.json({ error: 'fair_cancelled_or_incomplete' }, 409);
  }

  const { error: updErr } = await scopeToCompany(
    sb
      .from('mfg_sales_orders')
      .update({
        project_id: projectId,
        fair_match: projectId == null ? 'AMBIGUOUS' : 'PICKED',
      })
      .eq('doc_no', docNo),
    c,
  );
  if (updErr) return c.json({ error: 'fair_update_failed' }, 500);

  return c.json({ ok: true, docNo, projectId, companyId: activeCompanyId(c) ?? null });
});
mfgSoFairs.get('/active-venue', async (c) => {
  const hu = c.get('houzsUser');
  const uid = hu?.id != null ? Number(hu.id) : NaN;
  const dateRaw = c.req.query('date');
  const soDate =
    typeof dateRaw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateRaw)
      ? dateRaw.slice(0, 10)
      : todayMyt();
  const EMPTY = {
    venueId: null, venueName: null, projectName: null,
    source: null, projectId: null, showroomName: null,
  };
  if (!Number.isFinite(uid)) return c.json(EMPTY);
  try {
    const sb = c.get('supabase');
    const staffId = await resolveCallerStaffId(sb, uid);
    const { pmsCandidates, showroom } = await loadVenueBindingInputs({
      db: c.env.DB, sb: sb as unknown as VenueBindingSb, userId: uid, staffId,
    });
    const binding = resolveVenueBinding({ soDate, pmsCandidates, showroom });
    if (!binding.venueName) return c.json(EMPTY);

    let venueId: string | null = null;
    try {
      /* Company-scoped (mig 0093): venue NAMES are not unique across the two
         masters, so an unscoped match hands this company the OTHER company's
         venue id — and that id is what the SO stores. See projects-pms.md. */
      const row = await c.env.DB.prepare(
        `SELECT id FROM project_venues
          WHERE lower(trim(name)) = lower(trim(?)) AND active = 1${activeCompanySql(c)} LIMIT 1`,
      )
        .bind(binding.venueName)
        .first<{ id?: number | null }>();
      venueId = row?.id != null ? String(row.id) : null;
    } catch {
      venueId = null;
    }
    return c.json({
      venueId,
      venueName: binding.venueName,
      projectName: binding.projectName,
      projectId: binding.projectId,
      source: binding.source,
      showroomName: showroom && binding.source === 'SHOWROOM' ? showroom.warehouseName : null,
    });
  } catch {
    return c.json(EMPTY);
  }
});


