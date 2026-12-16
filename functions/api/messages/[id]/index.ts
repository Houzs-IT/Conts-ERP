import { mayWork } from '../../../_lib/access';
import { type Env, one, json, fail } from '../../../_lib/db';
import { requireSession, isFieldRole } from '../../../_lib/auth';

/** GET /api/messages/:id — one message of a guest conversation and whether it reached the guest (the AI Connector's
 *  "before" for sending a failed reply again). The same access as sending it again. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Only operations and management can message guests.', 403);
  if (!mayWork(session, ['management', 'operations_manager', 'operations_staff'])) return fail('FORBIDDEN', 'You can read messages but not send them.', 403);
  const m = await one<{ id: string; thread_id: string; body: string; direction: string; delivery_state: string | null; channel: string | null; created_at: string }>(env, `
    SELECT m.id, m.thread_id, m.body, m.direction, m.delivery_state, t.channel, m.created_at::text AS created_at
    FROM messages m JOIN message_threads t ON t.id = m.thread_id WHERE m.id = ?`, String(params.id));
  if (!m) return fail('NOT_FOUND', 'That message no longer exists.', 404);
  return json({ data: { id: m.id, threadId: m.thread_id, body: m.body, direction: m.direction, deliveryState: m.delivery_state, channel: m.channel, createdAt: m.created_at } });
};
