import { type Env, one, json, fail, audit, nowIso } from '../../../_lib/db';
import { requireSession, isFieldRole } from '../../../_lib/auth';
import { checkSen, invalid, type Fields } from '../../../_lib/validate';
import { countsAsIncome, incomeNotice, stayMonthsOf } from '../../../_lib/lockGuards';
import { reissueInvoiceAfterChange } from '../../../_lib/guestDocuments';

const SITE: Record<string, string> = { airbnb: 'Airbnb', booking_com: 'Booking.com', agoda: 'Agoda' };

/** PATCH /api/reservations/:id/amount { grossBookingValue, reason? } — a direct reservation's guest total, after the guest
 *  has left too (chew, 8 Dec 2026: a direct reservation's amount is sometimes recorded wrong). A booking site's total is
 *  the site's, and a block or owner stay has no guest to pay, so those are refused, as are cancelled and no-show ones.
 *  The fees and taxes recorded stay as they are and the accommodation takes the difference, so the breakdown still adds
 *  up. The owner statement's income follows the new total (a month whose income is locked keeps its figures and the
 *  difference goes on, as for a change of dates); an issued invoice is replaced. The HostPlatform sync does not
 *  overwrite it (hostplatformImportDb.ts apiOnConflict). The guest is not messaged. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Cleaners and technicians cannot change reservations.', 403);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  if (!b || typeof b !== 'object') return fail('VALIDATION', 'Enter the guest total.', 422, { grossBookingValue: 'Enter an amount.' });
  const fields: Fields = {};
  checkSen(fields, 'grossBookingValue', b.grossBookingValue, { label: 'Guest total', required: true });
  const bad = invalid(fields); if (bad) return bad;
  const gross = Math.round(Number(b.grossBookingValue));
  if (!Number.isFinite(gross) || gross < 0) return fail('VALIDATION', 'The guest total must be zero or more.', 422, { grossBookingValue: 'Enter an amount.' });
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 500) : '';

  const cur = await one<{ id: string; unit_id: string; state: string; channel: string; check_in: string; check_out: string; gross_booking_value: number }>(env,
    'SELECT id, unit_id, state, channel, check_in, check_out, gross_booking_value FROM reservations WHERE id = ?', id);
  if (!cur) return fail('NOT_FOUND', 'That reservation does not exist.', 404);
  if (SITE[cur.channel]) {
    return fail('OTA_LOCKED', `This reservation came from ${SITE[cur.channel]}: its total is set on ${SITE[cur.channel]}. Change it there; the change comes back here by itself.`, 409);
  }
  if (cur.channel === 'maintenance_block' || cur.channel === 'owner_stay') return fail('CONFLICT', 'Blocks and owner stays have no guest total.', 409);
  if (cur.state === 'cancelled' || cur.state === 'no_show') return fail('CONFLICT', 'The total of a cancelled or no-show reservation cannot change.', 409);
  const was = Number(cur.gross_booking_value);
  if (gross === was) return json({ id, grossBookingValue: gross, changed: false, effects: { invoice: null }, notice: null });

  // Written only if the reservation is still as it was read. The accommodation figure imported with it moves by the same
  // difference, so the money panel does not show the two sources disagreeing (bookingMoney.ts ledger).
  // vocab-ok: room_revenue is a column name
  const row = await one(env, `UPDATE reservations SET gross_booking_value = ?, room_revenue = CASE WHEN room_revenue IS NULL THEN NULL ELSE GREATEST(0, room_revenue + ?) END, updated_at = ?
    WHERE id = ? AND state = ? AND gross_booking_value = ? RETURNING id`, gross, gross - was, nowIso(), id, cur.state, was);
  if (!row) return fail('CONFLICT', 'This reservation changed while you were looking at it. Refresh and try again.', 409);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'reservation.amount', entityTable: 'reservations', entityId: id,
    before: { grossBookingValue: was }, after: { grossBookingValue: gross, ...(reason ? { reason } : {}) },
  });

  const notice = countsAsIncome(cur.state, cur.channel) ? await incomeNotice(env, cur.unit_id, stayMonthsOf(cur.check_in, cur.check_out)) : null;
  const reissued = cur.state !== 'inquiry' ? await reissueInvoiceAfterChange(env, session, id, 'total') : null;
  const invoice = reissued ? (reissued.problem ?? `Invoice ${reissued.voided} was voided and ${reissued.issued} issued for the new total.`) : null;
  return json({ id, grossBookingValue: gross, changed: true, effects: { invoice }, notice });
};
