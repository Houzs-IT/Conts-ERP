/**
 * Reservations whose guest moved to another unit part-way through (reservation_unit_moves, migration 0450h; chew,
 * 8 Dec 2026). The reservation keeps the unit HostPlatform gave it; a move counts while its day falls inside the
 * reservation, so each unit has at least one night. Owner money is split in ownerStatement.ts splitMovedStay; the
 * calendar, the dashboards, Performance and the owner portal read the same split from here (chew, 8 Dec 2026:
 * "可以，照建议改"). Cleaning and the Airbnb reconciliation stay on the reservation itself.
 */
import { type Env, all, one } from './db';

/** `amount` split over `nights` (each part's nights, one or more of them 0): every part but the last that has nights
 *  rounded to the sen, that last one the rest, so the parts always add up to the amount. */
export function byNights(amount: number, nights: number[]): number[] {
  const total = nights.reduce((a, b) => a + b, 0), last = nights.map(n => n > 0).lastIndexOf(true);
  if (!total || last < 0) return nights.map(() => 0);
  const out = nights.map((n, i) => (i === last ? 0 : Math.round((amount * n) / total)));
  out[last] = amount - out.reduce((a, b) => a + b, 0);
  return out;
}

let present = false;
/** Whether migration 0450h has run on this database. Once it has, the answer is kept. */
export async function movesReady(ask: (sql: string) => Promise<Array<{ ok: boolean }>>): Promise<boolean> {
  if (!present) present = !!(await ask(`SELECT to_regclass('reservation_unit_moves') IS NOT NULL AS ok`))[0]?.ok;
  return present;
}
export const movesReadyIn = (env: Env): Promise<boolean> => movesReady(sql => all<{ ok: boolean }>(env, sql));

/** SQL: the move `mv` counts for the reservation `r` (its day inside the reservation), as splitMovedStay requires. */
export const MOVE_INSIDE = `mv.moved_on::date > r.check_in::date AND mv.moved_on::date < r.check_out::date`;

/**
 * Reservations by the unit their nights were spent in, for a FROM clause (alias it): one row per reservation on its own
 * unit, or for a moved one two rows, the unit left (check-in to the move day) and the unit moved to (the move day to
 * checkout). Each row has `cols` (more reservation columns), then unit_id, check_in and check_out of that part,
 * stay_in and stay_out of the whole reservation, and moved_on, moved_side ('from' | 'to') and moved_other (the other
 * unit's id), all null when the reservation was not moved. Money is the whole reservation's: share it by
 * (check_out - check_in) / (stay_out - stay_in). Without the moves table (or for Demo mode's tables) every reservation
 * is one row.
 */
export function reservationParts(cols: string[], withMoves: boolean, table = 'reservations'): string {
  const head = cols.map(c => `r.${c}, `).join('');
  const whole = `SELECT ${head}r.unit_id, r.check_in, r.check_out, r.check_in AS stay_in, r.check_out AS stay_out,
      NULL::text AS moved_on, NULL::text AS moved_side, NULL::text AS moved_other FROM ${table} r`;
  if (!withMoves) return `(${whole})`;
  const moved = `FROM ${table} r JOIN reservation_unit_moves mv ON mv.reservation_id = r.id AND ${MOVE_INSIDE}`;
  return `(${whole} WHERE NOT EXISTS (SELECT 1 FROM reservation_unit_moves mv WHERE mv.reservation_id = r.id AND ${MOVE_INSIDE})
    UNION ALL SELECT ${head}mv.from_unit_id, r.check_in, mv.moved_on, r.check_in, r.check_out, mv.moved_on, 'from', mv.to_unit_id ${moved}
    UNION ALL SELECT ${head}mv.to_unit_id, mv.moved_on, r.check_out, r.check_in, r.check_out, mv.moved_on, 'to', mv.from_unit_id ${moved})`;
}

const dayNights = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 864e5));

/** One part's share of a moved reservation's money, the way the Unit report splits the host payout (byNights): the
 *  booking value and the site's fee each split by nights, so the part's host payout (value less fee) is its share. */
export function partMoney(gross: number, fee: number, part: { side: 'from' | 'to'; movedOn: string; stayIn: string; stayOut: string }): { gross: number; fee: number } {
  const nights = [dayNights(part.stayIn, part.movedOn), dayNights(part.movedOn, part.stayOut)];
  const i = part.side === 'from' ? 0 : 1;
  const payout = Math.max(0, gross - fee), feePart = byNights(fee, nights)[i];
  return { gross: byNights(payout, nights)[i] + feePart, fee: feePart };
}

/** The units that share each reservation's income: both units of a moved one. Reservations not moved are left out. */
export async function movedUnits(env: Env, reservationIds: string[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(reservationIds.filter(Boolean))];
  if (!ids.length || !(await movesReadyIn(env))) return new Map();
  const rows = await all<{ reservation_id: string; from_unit_id: string; to_unit_id: string }>(env, `
    SELECT mv.reservation_id, mv.from_unit_id, mv.to_unit_id FROM reservation_unit_moves mv JOIN reservations r ON r.id = mv.reservation_id
    WHERE mv.reservation_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND ${MOVE_INSIDE}`, JSON.stringify(ids));
  return new Map(rows.map(x => [x.reservation_id, [x.from_unit_id, x.to_unit_id]]));
}

export interface UnitMoveNote {
  movedOn: string; from: { building: string; unit: string }; to: { building: string; unit: string };
  /** False when the reservation's dates changed since and the move day is no longer inside them: nothing is split. */
  counts: boolean;
}

/** The move recorded on one reservation, for the reservation drawer; null when there is none. */
export async function unitMoveNote(env: Env, reservationId: string): Promise<UnitMoveNote | null> {
  if (!(await movesReadyIn(env))) return null;
  const m = await one<{ moved_on: string; from_building: string; from_unit: string; to_building: string; to_unit: string; counts: boolean }>(env, `
    SELECT mv.moved_on, fp.name AS from_building, COALESCE(NULLIF(fu.unit_code, ''), fu.unit_number) AS from_unit,
           tp.name AS to_building, COALESCE(NULLIF(tu.unit_code, ''), tu.unit_number) AS to_unit, (${MOVE_INSIDE}) AS counts
    FROM reservation_unit_moves mv JOIN reservations r ON r.id = mv.reservation_id
    JOIN units fu ON fu.id = mv.from_unit_id JOIN properties fp ON fp.id = fu.property_id
    JOIN units tu ON tu.id = mv.to_unit_id JOIN properties tp ON tp.id = tu.property_id
    WHERE mv.reservation_id = ?`, reservationId);
  return m ? { movedOn: m.moved_on, from: { building: m.from_building, unit: m.from_unit }, to: { building: m.to_building, unit: m.to_unit }, counts: !!m.counts } : null;
}
