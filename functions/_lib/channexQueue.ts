import { type Env, one, all, run, audit, nowIso } from './db';
import { channexConfigured, channexSendAri } from './channex';
import { channexMappingFor } from './channexSync';
import type { SalesChannel } from './channelPrice';
import { loadPricing, standardPrice } from './unitPricing';
import { rentalOnly } from './unitPurpose';

const CALLS_PER_KIND_PER_MINUTE = 10;
const CLAIM_LEASE_MS = 2 * 60_000;
const MAX_BACKOFF_MS = 30 * 60_000;
const FULL_SYNC_DAYS = 500;
const SENT_KEPT_MS = 3 * 864e5;
const CALLS_KEPT_MS = 30 * 864e5;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();

async function guarded(env: Env, unitId: string, action: string, body: () => Promise<void>) {
  try {
    if (!channexConfigured(env)) return;
    await body();
  } catch (e) {
    await audit(env, { actorId: null, actorLabel: 'Channex', action, entityTable: 'units', entityId: unitId, after: { error: e instanceof Error ? e.message : String(e) } }).catch(() => {});
  }
}

export function enqueueAvailability(env: Env, unitId: string, dateFrom: string, dateTo: string, availability: number): Promise<void> {
  return guarded(env, unitId, 'channex.enqueue_failed', async () => {
    if (dateTo < dateFrom) return;
    const m = await channexMappingFor(env, unitId);
    if (!m) return;
    const now = nowIso();
    await run(env, `INSERT INTO channex_outbox (id, kind, unit_id, property_id, room_type_id, date_from, date_to, availability, next_attempt_at, created_at)
      VALUES (?, 'availability', ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), unitId, m.propertyId, m.roomTypeId, dateFrom, dateTo, availability, now, now);
  });
}

export function enqueueRestrictions(env: Env, unitId: string, dateFrom: string, dateTo: string, r: { rateSen?: number; minStay?: number; stopSell?: boolean }, channel: SalesChannel = 'web'): Promise<void> {
  return guarded(env, unitId, 'channex.enqueue_failed', async () => {
    if (dateTo < dateFrom || (r.rateSen === undefined && r.minStay === undefined && r.stopSell === undefined)) return;
    const m = await channexMappingFor(env, unitId);
    if (!m) return;
    const plans = r.rateSen !== undefined ? [m.ratePlans[channel]].filter((x): x is string => !!x) : Object.values(m.ratePlans);
    const now = nowIso();
    for (const planId of plans) {
      await run(env, `INSERT INTO channex_outbox (id, kind, unit_id, property_id, rate_plan_id, date_from, date_to, rate, min_stay, stop_sell, next_attempt_at, created_at)
        VALUES (?, 'restrictions', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), unitId, m.propertyId, planId, dateFrom, dateTo,
        r.rateSen === undefined || r.rateSen <= 0 ? null : Math.round(r.rateSen) / 100, r.minStay ?? null, r.stopSell ?? null, now, now);
    }
  });
}

export function enqueueRestrictionsMany(env: Env, unitId: string, items: { dateFrom: string; dateTo: string; r: { rateSen?: number; minStay?: number; stopSell?: boolean }; channel?: SalesChannel }[]): Promise<void> {
  return guarded(env, unitId, 'channex.enqueue_failed', async () => {
    const wanted = items.filter(x => x.dateTo >= x.dateFrom && (x.r.rateSen !== undefined || x.r.minStay !== undefined || x.r.stopSell !== undefined));
    if (!wanted.length) return;
    const m = await channexMappingFor(env, unitId);
    if (!m) return;
    const now = nowIso();
    const rows = wanted.flatMap(({ dateFrom, dateTo, r, channel = 'web' }) =>
      (r.rateSen !== undefined ? [m.ratePlans[channel]].filter((x): x is string => !!x) : Object.values(m.ratePlans)).map(planId => ({
        id: crypto.randomUUID(), rate_plan_id: planId, date_from: dateFrom, date_to: dateTo,
        rate: r.rateSen === undefined || r.rateSen <= 0 ? null : Math.round(r.rateSen) / 100, min_stay: r.minStay ?? null, stop_sell: r.stopSell ?? null,
      })));
    if (!rows.length) return;
    await run(env, `INSERT INTO channex_outbox (id, kind, unit_id, property_id, rate_plan_id, date_from, date_to, rate, min_stay, stop_sell, next_attempt_at, created_at)
      SELECT x.id, 'restrictions', ?, ?, x.rate_plan_id, x.date_from, x.date_to, x.rate, x.min_stay, x.stop_sell, ?, ?
      FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, rate_plan_id text, date_from text, date_to text, rate numeric, min_stay int, stop_sell boolean)`,
      unitId, m.propertyId, now, now, JSON.stringify(rows));
  });
}

interface OutboxRow {
  id: string; kind: 'availability' | 'restrictions'; unit_id: string; property_id: string; room_type_id: string | null; rate_plan_id: string | null;
  date_from: string; date_to: string; availability: number | null; rate: string | number | null; min_stay: number | null; stop_sell: boolean | null; attempts: number;
}

function coalesce(rows: OutboxRow[]): Record<string, unknown>[] {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const key = r.kind === 'availability' ? `${r.room_type_id}|${r.date_from}|${r.date_to}` : `${r.rate_plan_id}|${r.date_from}|${r.date_to}`;
    const v = byKey.get(key) ?? (r.kind === 'availability'
      ? { property_id: r.property_id, room_type_id: r.room_type_id, date_from: r.date_from, date_to: r.date_to }
      : { property_id: r.property_id, rate_plan_id: r.rate_plan_id, date_from: r.date_from, date_to: r.date_to });
    if (r.kind === 'availability') v.availability = r.availability;
    else {
      if (r.rate !== null) v.rate = Number(r.rate).toFixed(2);
      if (r.min_stay !== null) { v.min_stay_arrival = r.min_stay; v.min_stay_through = r.min_stay; }
      if (r.stop_sell !== null) v.stop_sell = r.stop_sell;
    }
    byKey.delete(key);
    byKey.set(key, v);
  }
  return [...byKey.values()];
}

export interface CallResult { status: number; taskId: string | null; rows: number }
export interface FlushResult { availability?: CallResult; restrictions?: CallResult; calls: ({ kind: string; propertyId: string } & CallResult)[] }

const idList = (ids: string[]) => JSON.stringify(ids);
const ID_IN = 'id IN (SELECT jsonb_array_elements_text(?::text::jsonb))';

export async function flushChannexQueue(env: Env, opts: { fullSync?: boolean; deadline?: number } = {}): Promise<FlushResult> {
  const result: FlushResult = { calls: [] };
  if (!channexConfigured(env)) return result;
  await run(env, `DELETE FROM channex_outbox WHERE status = 'sent' AND sent_at < ?`, inMs(-SENT_KEPT_MS)).catch(() => {});
  await run(env, `DELETE FROM channex_calls WHERE called_at < ?
    AND NOT (status BETWEEN 200 AND 299 AND called_at = (SELECT max(called_at) FROM channex_calls WHERE status BETWEEN 200 AND 299))`, inMs(-CALLS_KEPT_MS)).catch(() => {});

  const rental = await rentalOnly(env, 'u');
  if (rental) await run(env, `DELETE FROM channex_outbox o USING units u WHERE u.id = o.unit_id AND u.purpose <> 'rental' AND o.status IN ('queued','sending','failed')`).catch(() => {});
  const outOfTime = () => opts.deadline !== undefined && Date.now() >= opts.deadline;
  for (const kind of ['availability', 'restrictions'] as const) {
    if (outOfTime()) break;
    const rows = await all<OutboxRow & { created_at: string }>(env, `
      UPDATE channex_outbox SET status = 'sending', next_attempt_at = ?
      WHERE id IN (
        SELECT id FROM channex_outbox
        WHERE kind = ? AND status IN ('queued','sending') AND next_attempt_at <= ?
        ORDER BY created_at LIMIT 5000 FOR UPDATE SKIP LOCKED)
      RETURNING id, kind, unit_id, property_id, room_type_id, rate_plan_id, date_from, date_to, availability, rate, min_stay, stop_sell, attempts, created_at`,
      inMs(CLAIM_LEASE_MS), kind, nowIso());
    if (!rows.length) continue;

    const byProperty = new Map<string, typeof rows>();
    for (const r of rows.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      byProperty.set(r.property_id, [...(byProperty.get(r.property_id) ?? []), r]);
    }

    for (const [propertyId, group] of byProperty) {
      const ids = group.map(r => r.id);
      if (outOfTime()) {
        await run(env, `UPDATE channex_outbox SET status = 'queued', next_attempt_at = ? WHERE ${ID_IN}`, nowIso(), idList(ids));
        continue;
      }
      const used = await one<{ n: number }>(env, `SELECT count(*)::int AS n FROM channex_calls WHERE property_id = ? AND kind = ? AND called_at > ?`, propertyId, kind, inMs(-60_000));
      if ((used?.n ?? 0) >= CALLS_PER_KIND_PER_MINUTE) {
        await run(env, `UPDATE channex_outbox SET status = 'queued', next_attempt_at = ? WHERE ${ID_IN}`, inMs(15_000), idList(ids));
        continue;
      }

      let status = 0, taskId: string | null = null, error: string | null = null;
      try {
        const res = await channexSendAri(env, kind, coalesce(group), opts.deadline !== undefined ? AbortSignal.timeout(Math.max(1, opts.deadline - Date.now())) : undefined);
        status = res.status;
        taskId = res.body?.data?.[0]?.id ?? null;
        if (!res.ok) error = JSON.stringify(res.body ?? {}).slice(0, 500);
      } catch (e) { error = e instanceof Error ? e.message : String(e); }

      await run(env, `INSERT INTO channex_calls (id, kind, property_id, called_at, status, task_id, row_count, full_sync) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        crypto.randomUUID(), kind, propertyId, nowIso(), status, taskId, group.length, !!opts.fullSync);
      const call = { status, taskId, rows: group.length };
      result.calls.push({ kind, propertyId, ...call });
      if (!result[kind] || !(status >= 200 && status < 300)) result[kind] = call;

      if (status >= 200 && status < 300) {
        await run(env, `UPDATE channex_outbox SET status = 'sent', sent_at = ?, task_id = ?, last_status = ?, last_error = NULL WHERE ${ID_IN}`, nowIso(), taskId, status, idList(ids));
      } else if (status === 0 || status === 429 || status >= 500) {
        const attempts = Math.max(...group.map(r => r.attempts)) + 1;
        const wait = Math.min(MAX_BACKOFF_MS, 30_000 * 2 ** (attempts - 1));
        await run(env, `UPDATE channex_outbox SET status = 'queued', attempts = attempts + 1, next_attempt_at = ?, last_status = ?, last_error = ? WHERE ${ID_IN}`, inMs(wait), status, error, idList(ids));
      } else {
        await run(env, `UPDATE channex_outbox SET status = 'failed', attempts = attempts + 1, last_status = ?, last_error = ? WHERE ${ID_IN}`, status, error, idList(ids));
        await audit(env, { actorId: null, actorLabel: 'Channex', action: 'channex.push_failed', entityTable: 'channex_outbox', entityId: ids[0], after: { kind, propertyId, status, rows: group.length, error } });
      }
    }
  }
  return result;
}

const QUIET_MS = 8_000;

export async function flushWhenQuiet(env: Env, deadline?: number): Promise<void> {
  if (!(await channexQueueHasDue(env))) return;
  const newest = await one<{ at: string | null }>(env, `SELECT max(created_at) AS at FROM channex_outbox WHERE status = 'queued'`);
  if (newest?.at && Date.parse(newest.at) > Date.now() - QUIET_MS) return;
  await flushChannexQueue(env, { deadline });
}
export const FLUSH_DELAY_MS = QUIET_MS + 1_000;
export const FLUSH_BUDGET_MS = 16_000;

export async function channexQueueHasDue(env: Env): Promise<boolean> {
  if (!channexConfigured(env)) return false;
  return !!(await one(env, `SELECT 1 AS x FROM channex_outbox WHERE status IN ('queued','sending') AND next_attempt_at <= ? LIMIT 1`, nowIso()));
}

function runs<T>(dates: string[], valueOf: (d: string) => T, same: (a: T, b: T) => boolean) {
  const out: { from: string; to: string; value: T }[] = [];
  for (const d of dates) {
    const v = valueOf(d);
    const last = out[out.length - 1];
    if (last && same(last.value, v)) last.to = d; else out.push({ from: d, to: d, value: v });
  }
  return out;
}

export async function queueFullSync(env: Env, unitIds?: string[], opts: { pricesOnly?: boolean } = {}): Promise<{ units: number }> {
  if (!channexConfigured(env)) return { units: 0 };
  const rental = await rentalOnly(env, 'units');
  const units = await all<{ id: string; base_rate: number; weekend_rate: number | null; channex_property_id: string; channex_room_type_id: string; channex_rate_plan_id: string; channex_rate_plan_airbnb: string | null; channex_rate_plan_booking_com: string | null; channex_rate_plan_agoda: string | null }>(env, `
    SELECT id, base_rate, weekend_rate, channex_property_id, channex_room_type_id, channex_rate_plan_id, channex_rate_plan_airbnb, channex_rate_plan_booking_com, channex_rate_plan_agoda FROM units
    WHERE channex_property_id IS NOT NULL AND channex_room_type_id IS NOT NULL AND channex_rate_plan_id IS NOT NULL${rental}
      ${unitIds ? 'AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb))' : ''}`, ...(unitIds ? [JSON.stringify(unitIds)] : []));
  if (!units.length) return { units: 0 };

  const today = (await one<{ d: string }>(env, `SELECT to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS d`))!.d;
  const last = addDays(today, FULL_SYNC_DAYS - 1);
  const dates: string[] = [];
  for (let i = 0; i < FULL_SYNC_DAYS; i++) dates.push(addDays(today, i));
  const ids = units.map(u => u.id);

  const stays = await all<{ unit_id: string; check_in: string; check_out: string }>(env, `
    SELECT unit_id, check_in, check_out FROM reservations
    WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND state IN ('pending','confirmed','checked_in') AND check_out > ? AND check_in <= ?`, JSON.stringify(ids), today, last);
  const rates = await all<{ unit_id: string; channel: string; rate_date: string; rate: number }>(env, `
    SELECT unit_id, channel, rate_date, rate FROM channel_rates WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND rate_date BETWEEN ? AND ?`, JSON.stringify(ids), today, last);
  const pricing = await loadPricing(env, ids, today, last);
  const restr = await all<{ unit_id: string; rate_date: string; min_stay: number | null; stop_sell: boolean }>(env, `
    SELECT unit_id, rate_date, min_stay, stop_sell FROM unit_restrictions WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND rate_date BETWEEN ? AND ?`, JSON.stringify(ids), today, last);

  await run(env, `DELETE FROM channex_outbox WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND status IN ('queued','failed')${opts.pricesOnly ? " AND kind = 'restrictions'" : ''}`, JSON.stringify(ids));
  const now = nowIso();
  const avail: Record<string, unknown>[] = [], restrictions: Record<string, unknown>[] = [];
  for (const u of units) {
    const taken = new Set<string>();
    for (const s of stays.filter(s => s.unit_id === u.id)) for (let d = s.check_in; d < s.check_out; d = addDays(d, 1)) taken.add(d);
    const resOn = new Map(restr.filter(r => r.unit_id === u.id).map(r => [r.rate_date, r]));

    for (const a of runs(dates, d => (taken.has(d) ? 0 : 1), (x, y) => x === y)) {
      avail.push({ id: crypto.randomUUID(), unit_id: u.id, property_id: u.channex_property_id, room_type_id: u.channex_room_type_id, date_from: a.from, date_to: a.to, availability: a.value });
    }
    const plans: [SalesChannel, string | null][] = [['web', u.channex_rate_plan_id], ['airbnb', u.channex_rate_plan_airbnb], ['booking_com', u.channex_rate_plan_booking_com], ['agoda', u.channex_rate_plan_agoda]];
    for (const [channel, planId] of plans) {
      if (!planId) continue;
      const rateOn = new Map(rates.filter(r => r.unit_id === u.id && r.channel === channel).map(r => [r.rate_date, Number(r.rate)]));
      const p = pricing.get(u.id);
      const night = (d: string) => ({ rate: rateOn.get(d) ?? (p ? standardPrice(p, channel, d) : Number(u.base_rate)), minStay: resOn.get(d)?.min_stay ?? 1, stopSell: !!resOn.get(d)?.stop_sell });
      for (const r of runs(dates, night, (x, y) => x.rate === y.rate && x.minStay === y.minStay && x.stopSell === y.stopSell)) {
        restrictions.push({ id: crypto.randomUUID(), unit_id: u.id, property_id: u.channex_property_id, rate_plan_id: planId, date_from: r.from, date_to: r.to, rate: r.value.rate > 0 ? r.value.rate / 100 : null, min_stay: r.value.minStay, stop_sell: r.value.stopSell });
      }
    }
  }
  if (!opts.pricesOnly) await run(env, `INSERT INTO channex_outbox (id, kind, unit_id, property_id, room_type_id, date_from, date_to, availability, next_attempt_at, created_at)
    SELECT id, 'availability', unit_id, property_id, room_type_id, date_from, date_to, availability, ?, ?
    FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, unit_id text, property_id text, room_type_id text, date_from text, date_to text, availability int)`, now, now, JSON.stringify(avail));
  await run(env, `INSERT INTO channex_outbox (id, kind, unit_id, property_id, rate_plan_id, date_from, date_to, rate, min_stay, stop_sell, next_attempt_at, created_at)
    SELECT id, 'restrictions', unit_id, property_id, rate_plan_id, date_from, date_to, rate, min_stay, stop_sell, ?, ?
    FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, unit_id text, property_id text, rate_plan_id text, date_from text, date_to text, rate numeric, min_stay int, stop_sell boolean)`, now, now, JSON.stringify(restrictions));
  return { units: units.length };
}

export async function queueNights(env: Env, unitIds: string[], dates: string[]): Promise<{ units: number; ranges: number }> {
  const out = { units: 0, ranges: 0 };
  if (!channexConfigured(env) || !unitIds.length || !dates.length) return out;
  const today = (await one<{ d: string }>(env, `SELECT to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS d`))!.d;
  const last = addDays(today, FULL_SYNC_DAYS - 1);
  const rental = await rentalOnly(env, 'units');
  const units = await all<{ id: string }>(env, `
    SELECT id FROM units WHERE channex_property_id IS NOT NULL AND channex_room_type_id IS NOT NULL AND channex_rate_plan_id IS NOT NULL${rental}
      AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(unitIds));
  if (!units.length) return out;
  const ids = units.map(u => u.id);
  const pricing = await loadPricing(env, ids, today, last);
  const custom = await all<{ unit_id: string; channel: string; rate_date: string; rate: number }>(env, `
    SELECT unit_id, channel, rate_date, rate FROM channel_rates WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      AND rate_date IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(ids), JSON.stringify([...new Set(dates.flatMap(d => [d, addDays(d, -1)]))]));
  for (const id of ids) {
    const p = pricing.get(id);
    if (!p) continue;
    const nights = [...new Set(dates.flatMap(d => (p.levels.holidayEve ? [addDays(d, -1), d] : [d])))].filter(d => d >= today && d <= last).sort();
    if (!nights.length) continue;
    const items = (['web', 'airbnb', 'booking_com', 'agoda'] as SalesChannel[]).flatMap(channel => nights.map(d => ({
      dateFrom: d, dateTo: d, channel,
      r: { rateSen: Number(custom.find(c => c.unit_id === id && c.channel === channel && c.rate_date === d)?.rate ?? standardPrice(p, channel, d)) },
    })));
    await enqueueRestrictionsMany(env, id, items);
    out.units++; out.ranges += items.length;
  }
  return out;
}
