import { type Env, json, fail } from '../../../../_lib/db';
import { requireSession } from '../../../../_lib/auth';
import { hubFor, relay, askHub, readForm, auditSent, REQUEST_CODE } from '../../../../_lib/itHub';

/** GET /api/it-support/tickets/:code — one of the signed-in person's own IT requests (session.userId) with what IT
 *  has said on it. Opening it marks it read, so its count leaves the menu. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const { hub, refusal } = hubFor(env, session);
  if (!hub) return refusal;
  const code = String(params.code);
  if (!REQUEST_CODE.test(code)) return fail('NOT_FOUND', 'That IT request could not be found.', 404);
  return relay(hub, `/tickets/${code}`);
};

/** PATCH /api/it-support/tickets/:code (JSON: title, description) — the signed-in person changes their own IT request
 *  while IT has not picked it up. The Hub answers 409 once IT has: that is said back as it is. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const { hub, refusal } = hubFor(env, session);
  if (!hub) return refusal;
  const code = String(params.code);
  if (!REQUEST_CODE.test(code)) return fail('NOT_FOUND', 'That IT request could not be found.', 404);

  const input = await readForm(request);
  if (!input) return fail('VALIDATION', 'That could not be read. Check the title and details and send it again.', 422);
  const title = (input.fields.title ?? '').trim();
  if (!title) return fail('VALIDATION', 'Say in a few words what the problem is.', 422);
  const description = (input.fields.description ?? '').trim();

  const sent = await askHub<{ ok: boolean; code: string; updated_at: string }>(hub, `/tickets/${code}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, description }) },
    'IT has this request now, so it can no longer be changed here. Reply on it instead.');
  if (sent.refusal) return sent.refusal;
  await auditSent(env, session, 'it_support.edit', code);
  return json(sent.data);
};
