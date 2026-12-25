import { type Env, all, one, json, fail, audit, nowIso } from '../../../_lib/db';
import { requireSession, type Session } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { hasMovesTable, stayParts, type PaymentPiece, type Query, type StayRow } from '../../../_lib/ownerStatement';
import { unitCode } from '../../../_lib/ownerReport';
import { syncLate } from '../../../_lib/ownerLocks';
import { nightsBetween } from '../../../_lib/revenue';
import { CHANNEL_LABEL } from '../../../_lib/hostplatformImport';

/** A guest who moved to another unit part way through a stay (chew, 8 Dec 2026: the booking stays on the unit it was made
 *  for in HostPlatform, so its whole income went to that unit's owner). Recorded on the Unit report (double-click a stay
 *  under Reservation Income); the booking itself is left as it is. The statement engine then splits the stay by nights
 *  between the two units (functions/_lib/ownerStatement.ts splitMovedStay); a month already locked keeps its figures and
 *  the difference reaches the owners as a late change (syncLate, run here for both units).
 *    GET    /api/reservations/:id/unit-move   the stay, its amount and its move, for the dialog
 *    POST   /api/reservations/:id/unit-move   { movedOn, toUnitId, note? }: movedOn is the first night in the new unit
 *    DELETE /api/reservations/:id/unit-move   undo the move: the whole stay goes back to its unit
 *  Whoever may lock income (lockIncome, the Unit report's Revenue lock) may move a stay's income. */

const COUNTED = ['confirmed', 'checked_in', 'checked_out'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: string) => DAY.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

interface StayDb {
  id: string; unit_id: string; check_in: string; check_out: string; state: string; channel: string; external_ref: string | null;
  collected_revenue: number; host_payout: number; guest_name: string | null; property_name: string; unit_number: string;
}
interface MoveDb {
  id: string; moved_on: string; from_unit_id: string; to_unit_id: string; note: string | null; created_by_name: string; created_at: string;
  from_property: string; from_number: string; to_property: string; to_number: string;
}

async function gate(request: Request, env: Env): Promise<{ session?: Session; response?: Response }> {
  const { session, response } = await requireSession(request, env);
  if (!session) return { response: response! };
  if (!can(session, 'lockIncome', 'edit')) return { response: fail('FORBIDDEN', 'Only someone who may lock income on the Unit report can move a reservation\'s income to another unit.', 403) };
  return { session };
}

const loadStay = (env: Env, id: string) => one<StayDb>(env, `
  SELECT r.id, r.unit_id, r.check_in, r.check_out, r.state, r.channel, r.external_ref, r.collected_revenue,
         GREATEST(0, r.gross_booking_value - COALESCE(r.channel_fee, 0)) AS host_payout, g.full_name AS guest_name,
         p.name AS property_name, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number
  FROM reservations r JOIN units u ON u.id = r.unit_id JOIN properties p ON p.id = u.property_id LEFT JOIN guests g ON g.id = r.guest_id
  WHERE r.id = ?`, id);

const loadMove = (env: Env, id: string) => one<MoveDb>(env, `
  SELECT m.id, m.moved_on, m.from_unit_id, m.to_unit_id, m.note, m.created_by_name, m.created_at,
         fp.name AS from_property, COALESCE(NULLIF(fu.unit_code, ''), fu.unit_number) AS from_number,
         tp.name AS to_property, COALESCE(NULLIF(tu.unit_code, ''), tu.unit_number) AS to_number
  FROM reservation_unit_moves m
  JOIN units fu ON fu.id = m.from_unit_id JOIN properties fp ON fp.id = fu.property_id
  JOIN units tu ON tu.id = m.to_unit_id JOIN properties tp ON tp.id = tu.property_id
  WHERE m.reservation_id = ?`, id);

/** The amount the stay's income is split from, as splitMovedStay works it out: the host payout where there is one,
 *  else the money recorded against the stay. */
async function stayAmount(env: Env, s: StayDb): Promise<number> {
  if (Number(s.host_payout) > 0) return Number(s.host_payout);
  const pieces = await all<PaymentPiece>(env, 'SELECT reservation_id, amount, status, kind, source, note FROM booking_payments WHERE reservation_id = ?', s.id);
  const row: StayRow = { id: s.id, unit_id: s.unit_id, check_in: s.check_in.slice(0, 10), check_out: s.check_out.slice(0, 10), collected_revenue: Number(s.collected_revenue),
    channel: s.channel, external_ref: s.external_ref, guest_name: s.guest_name };
  return (stayParts(row, pieces) ?? [{ amount: row.collected_revenue }]).reduce((n, p) => n + Number(p.amount), 0);
}

const moveJson = (m: MoveDb) => ({
  movedOn: m.moved_on, fromUnitId: m.from_unit_id, toUnitId: m.to_unit_id,
  fromCode: unitCode(m.from_property, m.from_number), toCode: unitCode(m.to_property, m.to_number),
  fromName: `${m.from_property} ${m.from_number}`, toName: `${m.to_property} ${m.to_number}`,
  note: m.note, by: m.created_by_name, at: m.created_at,
});

/** The late changes of both units' locked months follow at once; the 15-minute cron would catch up anyway. */
const followLocks = (env: Env, unitIds: string[]) => syncLate(env, { unitIds: [...new Set(unitIds)] }).then(() => true, () => false);

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await gate(request, env);
  if (!session) return response!;
  const s = await loadStay(env, String(params.id));
  if (!s) return fail('NOT_FOUND', 'That reservation does not exist.', 404);
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const move = (await hasMovesTable(q)) ? await loadMove(env, s.id) : null;
  const checkIn = s.check_in.slice(0, 10), checkOut = s.check_out.slice(0, 10);
  return json({
    stay: {
      id: s.id, unitId: s.unit_id, unitCode: unitCode(s.property_name, s.unit_number), unitName: `${s.property_name} ${s.unit_number}`,
      checkIn, checkOut, nights: nightsBetween(checkIn, checkOut),
      guestName: s.guest_name, channel: (CHANNEL_LABEL as Record<string, string>)[s.channel] ?? s.channel, reference: s.external_ref, amount: await stayAmount(env, s),
    },
    move: move ? moveJson(move) : null,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await gate(request, env);
  if (!session) return response!;
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  if (!(await hasMovesTable(q))) return fail('CONFLICT', 'Moving a reservation to another unit is not set up on this database yet.', 409);
  const b = await request.json<{ movedOn?: unknown; toUnitId?: unknown; note?: unknown }>().catch(() => null);
  const movedOn = typeof b?.movedOn === 'string' ? b.movedOn : '', toUnitId = typeof b?.toUnitId === 'string' ? b.toUnitId : '';
  const note = typeof b?.note === 'string' ? b.note.trim().slice(0, 500) || null : null;
  if (!isDay(movedOn)) return fail('VALIDATION', 'Pick the day the guest moved.', 422, { movedOn: 'Pick a date.' });
  if (!toUnitId) return fail('VALIDATION', 'Pick the unit the guest moved to.', 422, { toUnitId: 'Pick a unit.' });

  const s = await loadStay(env, String(params.id));
  if (!s) return fail('NOT_FOUND', 'That reservation does not exist.', 404);
  if (!COUNTED.includes(s.state) || s.channel === 'maintenance_block' || s.channel === 'owner_stay') {
    return fail('CONFLICT', 'Only a guest reservation that counts as income can be moved to another unit.', 409);
  }
  const checkIn = s.check_in.slice(0, 10), checkOut = s.check_out.slice(0, 10);
  if (!(movedOn > checkIn && movedOn < checkOut)) {
    return fail('VALIDATION', 'The guest spends at least one night in each unit: pick a day after check-in and before checkout.', 422, { movedOn: `After ${checkIn} and before ${checkOut}.` });
  }
  if (toUnitId === s.unit_id) return fail('VALIDATION', 'The guest moved to another unit: pick a unit other than the reservation\'s own.', 422, { toUnitId: 'Pick another unit.' });
  const to = await one<{ id: string }>(env, 'SELECT id FROM units WHERE id = ?', toUnitId);
  if (!to) return fail('VALIDATION', 'That unit does not exist.', 422, { toUnitId: 'Pick a unit from the list.' });

  const at = nowIso();
  const [made] = await all<{ id: string }>(env, `
    INSERT INTO reservation_unit_moves (id, reservation_id, moved_on, from_unit_id, to_unit_id, note, created_by, created_by_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (reservation_id) DO NOTHING RETURNING id`,
    `rum-${crypto.randomUUID()}`, s.id, movedOn, s.unit_id, toUnitId, note, session.userId, session.fullName, at);
  if (!made) return fail('CONFLICT', 'This reservation is already moved to another unit. Undo that move first.', 409);
  const after = { movedOn, fromUnitId: s.unit_id, toUnitId, note };
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'reservation.unit_move', entityTable: 'reservations', entityId: s.id, after });
  const late = await followLocks(env, [s.unit_id, toUnitId]);
  const move = await loadMove(env, s.id);
  return json({ id: s.id, move: move ? moveJson(move) : null, lateUpdated: late }, 201);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await gate(request, env);
  if (!session) return response!;
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  if (!(await hasMovesTable(q))) return fail('NOT_FOUND', 'This reservation is not moved.', 404);
  const id = String(params.id);
  const [gone] = await all<{ moved_on: string; from_unit_id: string; to_unit_id: string; note: string | null }>(env,
    'DELETE FROM reservation_unit_moves WHERE reservation_id = ? RETURNING moved_on, from_unit_id, to_unit_id, note', id);
  if (!gone) return fail('NOT_FOUND', 'This reservation is not moved.', 404);
  const before = { movedOn: gone.moved_on, fromUnitId: gone.from_unit_id, toUnitId: gone.to_unit_id, note: gone.note };
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'reservation.unit_move_undo', entityTable: 'reservations', entityId: id, before });
  const late = await followLocks(env, [gone.from_unit_id, gone.to_unit_id]);
  return json({ id, move: null, lateUpdated: late });
};
