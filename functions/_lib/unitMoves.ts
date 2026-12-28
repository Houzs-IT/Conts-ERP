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
export async function movesReady(ask: (sql: string) => Promise<Array<{ ok: boolean }>>): Promise<boolean> {
  if (!present) present = !!(await ask(`SELECT to_regclass('reservation_unit_moves') IS NOT NULL AS ok`))[0]?.ok;
  return present;
}
export const movesReadyIn = (env: Env): Promise<boolean> => movesReady(sql => all<{ ok: boolean }>(env, sql));

export const MOVE_INSIDE = `mv.moved_on::date > r.check_in::date AND mv.moved_on::date < r.check_out::date`;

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

export function partMoney(gross: number, fee: number, part: { side: 'from' | 'to'; movedOn: string; stayIn: string; stayOut: string }): { gross: number; fee: number } {
  const nights = [dayNights(part.stayIn, part.movedOn), dayNights(part.movedOn, part.stayOut)];
  const i = part.side === 'from' ? 0 : 1;
  const payout = Math.max(0, gross - fee), feePart = byNights(fee, nights)[i];
  return { gross: byNights(payout, nights)[i] + feePart, fee: feePart };
}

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
  counts: boolean;
}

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
