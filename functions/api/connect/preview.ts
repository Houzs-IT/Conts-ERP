import { type Env, one, json, fail } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { isConnectConfigured, assembleConnectContact, connectAutomations, templateRefusal, templatesForStay, CONNECT_FIELD_KEYS, CONNECT_TEMPLATES } from '../../_lib/connect';

/** GET /api/connect/preview?reservationId= | ?guestId= — the Connect template variables for a stay,
 *  for the operator to check before sending. Sensitive codes come back masked (bullets): the clear
 *  values never reach the browser, only the server-side send. Same ops/management gate as messaging. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  // Same gate as sending, so previewing a template needs the reservations write level too: management and
  // operations (edit on Reservations), not Finance (view only), field accounts or owners — matching /api/messages.
  if (!can(session, 'reservations', 'edit')) return fail('FORBIDDEN', 'Only operations and management can message guests.', 403);

  const url = new URL(request.url);
  let reservationId = url.searchParams.get('reservationId');
  const guestId = url.searchParams.get('guestId');
  if (!reservationId && guestId) {
    const r = await one<{ id: string }>(env, `SELECT id FROM reservations WHERE guest_id = ? AND state != 'cancelled' ORDER BY check_in DESC LIMIT 1`, guestId);
    reservationId = r?.id ?? null;
  }
  if (!reservationId) return fail('NOT_FOUND', 'There is no reservation to build a template for.', 404);

  const assembled = await assembleConnectContact(env, reservationId, { mask: true });
  if (!assembled) return fail('NOT_FOUND', 'That reservation no longer exists.', 404);

  // Only this stay's building and unit. CONNECT_AUTOMATIONS can narrow it; without it, every template the ERP knows.
  const listed = connectAutomations(env.CONNECT_AUTOMATIONS);
  const automations = templatesForStay(listed.length ? listed : Object.keys(CONNECT_TEMPLATES), assembled);

  return json({
    configured: isConnectConfigured(env),
    reservationId,
    name: assembled.name,
    phone: assembled.phone,
    attributes: assembled.attributes,
    missing: assembled.missing,
    fields: CONNECT_FIELD_KEYS,
    automations,
    refusals: Object.fromEntries(automations.map(a => [a, templateRefusal(a, assembled)])),
  });
};
