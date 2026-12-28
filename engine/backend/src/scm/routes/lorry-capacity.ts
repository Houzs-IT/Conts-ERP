import { Hono } from 'hono';
import { z } from 'zod';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { paginateAll } from '../lib/paginate-all';
import { activeCompanyId } from '../lib/companyScope';

export const lorryCapacity = new Hono<{ Bindings: Env; Variables: Variables }>();
lorryCapacity.use('*', supabaseAuth);

function dual<T = unknown>(row: Record<string, unknown>, snake: string): T {
  const camel = snake.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
  return (row[camel] ?? row[snake]) as T;
}

const DASHBOARD_REASON = 'Repair days (dashboard)';

function dayMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const s = String(iso).slice(0, 10);
  const t = new Date(`${s}T00:00:00Z`).getTime();
  return Number.isFinite(t) ? t : null;
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY = 86_400_000;

function isWorkingDay(ms: number): boolean {
  return new Date(ms).getUTCDay() !== 0;
}

function countWorkingDays(fromMs: number, toMs: number): number {
  if (toMs < fromMs) return 0;
  let n = 0;
  for (let d = fromMs; d <= toMs; d += DAY) if (isWorkingDay(d)) n += 1;
  return n;
}

function clippedWorkingDays(winFrom: number, winTo: number, rangeFrom: number, rangeTo: number): number {
  const lo = Math.max(winFrom, rangeFrom);
  const hi = Math.min(winTo, rangeTo);
  return countWorkingDays(lo, hi);
}

function round(n: number | null, dp = 0): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function safeDiv(num: number, den: number): number | null {
  if (!den || !Number.isFinite(den)) return null;
  const r = num / den;
  return Number.isFinite(r) ? r : null;
}

type FleetFilter = 'all' | 'internal' | 'outsourced';

lorryCapacity.get('/', async (c) => {
  const sb = c.get('supabase');

  const now = new Date();
  const defFrom = isoOf(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const defTo = isoOf(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const from = (c.req.query('from') || defFrom).slice(0, 10);
  const to = (c.req.query('to') || defTo).slice(0, 10);
  const fleetParam = (c.req.query('fleet') ?? 'all').toLowerCase();
  const fleet: FleetFilter =
    fleetParam === 'internal' ? 'internal' : fleetParam === 'outsourced' ? 'outsourced' : 'all';

  const fromMs = dayMs(from);
  const toMs = dayMs(to);
  if (fromMs == null || toMs == null) return c.json({ error: 'bad_range', reason: 'from / to must be YYYY-MM-DD' }, 400);

  const workingDays = countWorkingDays(fromMs, toMs);

  let lq = sb.from('lorries')
    .select('id, plate, type, is_internal, active')
    .eq('active', true)
    .order('plate');
  if (fleet === 'internal') lq = lq.eq('is_internal', true);
  if (fleet === 'outsourced') lq = lq.eq('is_internal', false);
  const { data: lorryRows, error: lErr } = await lq;
  if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);

  type LorryAcc = {
    id: string;
    plate: string;
    type: string | null;
    isInternal: boolean;
    repairDays: number;
    tripDates: Set<string>;
    deliveryTripDates: Set<string>;
    totalTrips: number;
    deliveries: number;
    pickups: number;
    services: number;
    setupDismantle: number;
    deliveryRevenueSen: number;
  };
  const byLorry = new Map<string, LorryAcc>();
  for (const r of (lorryRows ?? []) as Array<Record<string, unknown>>) {
    const id = dual<string>(r, 'id');
    byLorry.set(id, {
      id,
      plate: dual<string>(r, 'plate') ?? '—',
      type: dual<string | null>(r, 'type') ?? null,
      isInternal: dual<boolean | null>(r, 'is_internal') !== false,
      repairDays: 0,
      tripDates: new Set<string>(),
      deliveryTripDates: new Set<string>(),
      totalTrips: 0,
      deliveries: 0,
      pickups: 0,
      services: 0,
      setupDismantle: 0,
      deliveryRevenueSen: 0,
    });
  }

  {
    const { data: maint } = await paginateAll<Record<string, unknown>>((lo, hi) =>
      sb.from('lorry_maintenance')
        .select('lorry_id, unavailable_from, unavailable_to')
        .lte('unavailable_from', to)
        .gte('unavailable_to', from)
        .range(lo, hi),
    );
    for (const m of (maint ?? [])) {
      const lid = dual<string>(m, 'lorry_id');
      const acc = byLorry.get(lid);
      if (!acc) continue;
      const wf = dayMs(dual<string>(m, 'unavailable_from'));
      const wt = dayMs(dual<string>(m, 'unavailable_to'));
      if (wf == null || wt == null) continue;
      acc.repairDays += clippedWorkingDays(wf, wt, fromMs, toMs);
    }
  }

  type TripMeta = { lorryId: string | null; date: string };
  const tripMeta = new Map<string, TripMeta>();
  {
    const { data: trips } = await paginateAll<Record<string, unknown>>((lo, hi) =>
      sb.from('trips')
        .select('id, lorry_id, trip_date, status')
        .gte('trip_date', from)
        .lte('trip_date', to)
        .neq('status', 'CANCELLED')
        .range(lo, hi),
    );
    for (const t of (trips ?? [])) {
      const id = dual<string>(t, 'id');
      const lorryId = dual<string | null>(t, 'lorry_id') ?? null;
      const date = String(dual<string>(t, 'trip_date') ?? '').slice(0, 10);
      tripMeta.set(id, { lorryId, date });
      if (!lorryId) continue;
      const acc = byLorry.get(lorryId);
      if (!acc) continue;
      acc.totalTrips += 1;
      if (date) acc.tripDates.add(date);
    }
  }

  const tripIds = [...tripMeta.keys()];
  if (tripIds.length > 0) {
    const CHUNK = 200;
    for (let i = 0; i < tripIds.length; i += CHUNK) {
      const batch = tripIds.slice(i, i + CHUNK);
      const { data: stops } = await paginateAll<Record<string, unknown>>((lo, hi) =>
        sb.from('trip_stops')
          .select('trip_id, stop_type, revenue_sen')
          .in('trip_id', batch)
          .range(lo, hi),
      );
      for (const s of (stops ?? [])) {
        const tid = dual<string>(s, 'trip_id');
        const meta = tripMeta.get(tid);
        if (!meta || !meta.lorryId) continue;
        const acc = byLorry.get(meta.lorryId);
        if (!acc) continue;
        const kind = String(dual<string>(s, 'stop_type') ?? '').toUpperCase();
        if (kind === 'DELIVERY') {
          acc.deliveries += 1;
          acc.deliveryRevenueSen += Number(dual(s, 'revenue_sen') ?? 0);
          if (meta.date) acc.deliveryTripDates.add(meta.date);
        } else if (kind === 'PICKUP') {
          acc.pickups += 1;
        } else if (kind === 'SERVICE' || kind === 'INSPECTION') {
          acc.services += 1;
        } else if (kind === 'SETUP' || kind === 'DISMANTLE') {
          acc.setupDismantle += 1;
        }
      }
    }
  }

  const lorries = [...byLorry.values()].map((a) => {
    const availableDays = Math.max(0, workingDays - a.repairDays);
    const workDays = a.tripDates.size;
    const deliveryDays = a.deliveryTripDates.size;
    const utilisation = safeDiv(a.totalTrips, availableDays);
    const ordersPerTrip = safeDiv(a.deliveries, a.totalTrips);
    const revenuePerOrderSen = safeDiv(a.deliveryRevenueSen, a.deliveries);
    const revenuePerTripSen = safeDiv(a.deliveryRevenueSen, a.totalTrips);
    return {
      lorry_id: a.id,
      plate: a.plate,
      type: a.type,
      is_internal: a.isInternal,
      work_days: workDays,
      repair_days: a.repairDays,
      available_days: availableDays,
      utilisation: round(utilisation, 4),
      total_trips: a.totalTrips,
      delivery_days: deliveryDays,
      deliveries: a.deliveries,
      orders_per_trip: round(ordersPerTrip, 2),
      setup_dismantle: a.setupDismantle,
      pickups: a.pickups,
      services: a.services,
      delivery_revenue_sen: a.deliveryRevenueSen,
      revenue_per_order_sen: revenuePerOrderSen == null ? null : Math.round(revenuePerOrderSen),
      revenue_per_trip_sen: revenuePerTripSen == null ? null : Math.round(revenuePerTripSen),
    };
  });

  const sum = (sel: (l: typeof lorries[number]) => number) => lorries.reduce((m, l) => m + sel(l), 0);
  const totalTrips = sum((l) => l.total_trips);
  const availableDaysTotal = sum((l) => l.available_days);
  const deliveriesTotal = sum((l) => l.deliveries);
  const deliveryRevenueTotal = sum((l) => l.delivery_revenue_sen);
  const totals = {
    lorries: lorries.length,
    total_trips: totalTrips,
    available_days: availableDaysTotal,
    utilisation: round(safeDiv(totalTrips, availableDaysTotal), 4),
    orders_per_delivery_trip: round(safeDiv(deliveriesTotal, totalTrips), 2),
    delivery_revenue_sen: deliveryRevenueTotal,
    revenue_per_order_sen: (() => {
      const v = safeDiv(deliveryRevenueTotal, deliveriesTotal);
      return v == null ? null : Math.round(v);
    })(),
    revenue_per_trip_sen: (() => {
      const v = safeDiv(deliveryRevenueTotal, totalTrips);
      return v == null ? null : Math.round(v);
    })(),
  };

  return c.json({
    lorries,
    totals,
    workingDays,
    range: { from, to, fleet },
  });
});

/* ──────────────────────────────────────────────────────────────────────────
   PATCH /lorry-capacity/lorries/:id/in-house — toggle is_internal inline.

   DELIBERATELY NOT COMPANY-SCOPED. scm.lorries is the GLOBAL fleet master —
   MULTICOMPANY-MODULE-MAP.md classes TMS drivers / helpers / lorries as SHARED,
   one copy for all companies, and every read on this dashboard (and in
   lorries.ts, fleet-maintenance.ts) lists the whole fleet. In-house vs
   Outsourced is a fact about the vehicle, not about a company's books; scoping
   this write would make the flag settable only by whichever company happened to
   insert the lorry and stale for the other, while the shared dashboard kept
   showing it. The gate here is the transportation area guard, not company_id.
   ─────────────────────────────────────────────────────────────────────────*/
const inHouseSchema = z.object({ isInternal: z.boolean() });

lorryCapacity.patch('/lorries/:id/in-house', async (c) => {
  // company-scope: UNIFIED FLEET — deliberate, not an oversight. lorries.ts:132
  // and drivers.ts:24-26,48 declare one shared fleet/roster across ALL companies
  // ("every company's TMS page shows the same lorries/drivers"), and driver_code
  // carries a bare UNIQUE so per-company minting would collide across tenants.
  // scm.lorry_service_records' own DDL (mig 0121) spells out the consequence:
  // company_id is stamped on insert but "NOT used to scope reads", because a
  // lorry's history must be visible wherever the lorry is. Verified 2026-08-13
  // against the DDL and both route declarations before deciding NOT to change
  // this handler.
  const id = c.req.param('id');
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = inHouseSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);

  const sb = c.get('supabase');
  const { data, error } = await sb.from('lorries')
    .update({ is_internal: parsed.data.isInternal, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, plate, is_internal')
    .single();
  if (error) {
    /* DEAD BRANCH -- here and at EVERY other 42501 site in this file. 42501 is
       Postgres permission-denied, i.e. RLS, and RLS cannot fire on this path: mig
       0061 enabled RLS on every scm table with NO policies, and the SCM client is
       the SERVICE-ROLE client (scm/middleware/auth.ts:93 -> db/supabase.ts
       getSupabaseService), which bypasses RLS by design. No scm function RAISEs
       42501 either -- the live tree's only ERRCODE is 22023. Do NOT read this as a
       permission check and do NOT treat it as scoping: the only boundary is this
       route's own predicate. (docs/audit-2026-08-13-ledger.md K1) */
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'update_failed', reason: error.message }, 500);
  }
  if (!data) return c.json({ error: 'not_found' }, 404);
  return c.json({ lorry: data });
});

const repairSchema = z.object({
  from: z.string().min(8),
  to: z.string().min(8),
  days: z.number().int().min(0),
});

lorryCapacity.put('/lorries/:id/repair-days', async (c) => {
  /* company-scope: UNIFIED FLEET — same verdict as PATCH /lorries/:id/in-house
     above, re-derived 2026-08-13 for the WRITE-specific question: the
     lorry_maintenance row is stamped `activeCompanyId(c)` while its parent
     scm.lorries row carries its own company_id (mig 0083), so the two CAN
     disagree. They are allowed to: mig 0121's DDL says company_id on these
     lorry-child tables is stamped on insert but "NOT used to scope reads",
     because a lorry's history must be visible wherever the lorry is. Checked
     every reader of lorry_maintenance — one in scm/lib/fleet-availability.ts,
     two in fleet-maintenance.ts, two in dp-orders.ts, two in this file (grep
     `from('lorry_maintenance')`) — and none selects, filters or groups on
     company_id; they all key on lorry_id and the date window. Grounding a lorry
     must ground it for BOTH companies' dispatchers, so scoping the DELETE of the
     prior managed window just below would be the actual bug: one company could
     not clear a repair window the other had opened. */
  const id = c.req.param('id');
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = repairSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);
  const { from, to } = parsed.data;
  const fromMs = dayMs(from);
  const toMs = dayMs(to);
  if (fromMs == null || toMs == null) return c.json({ error: 'bad_range' }, 400);

  const workingDays = countWorkingDays(fromMs, toMs);
  const days = Math.max(0, Math.min(parsed.data.days, workingDays));

  const sb = c.get('supabase');
  const user = c.get('user');

  await sb.from('lorry_maintenance')
    .delete()
    .eq('lorry_id', id)
    .eq('reason', DASHBOARD_REASON)
    .lte('unavailable_from', to)
    .gte('unavailable_to', from);

  if (days > 0) {
    let counted = 0;
    let end = fromMs;
    for (let d = fromMs; d <= toMs; d += DAY) {
      if (isWorkingDay(d)) counted += 1;
      end = d;
      if (counted >= days) break;
    }
    const { error } = await sb.from('lorry_maintenance').insert({
      company_id: activeCompanyId(c),
      lorry_id: id,
      unavailable_from: isoOf(fromMs),
      unavailable_to: isoOf(end),
      reason: DASHBOARD_REASON,
      created_by: (user as { id?: string } | null)?.id ?? null,
    });
    if (error) {
      if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
      return c.json({ error: 'insert_failed', reason: error.message }, 500);
    }
  }

  return c.json({ ok: true, lorry_id: id, repair_days: days, working_days: workingDays });
});

export default lorryCapacity;
