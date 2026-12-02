import { type Env, one, run, json, fail, audit, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { banksReady, mayEditBanks } from '../../_lib/banks';
import { bankCodeOf } from '../../_lib/bankList';

/** PATCH /api/banks/:code { name?, isActive? } — rename a bank, or hide / show it. A hidden bank is not offered for
 *  owners any more, but the owners and accounts that have it keep it. The code never changes. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayEditBanks(session)) return fail('FORBIDDEN', 'Only people who may change owners\' payout details can change the bank list.', 403);
  if (!(await banksReady(env))) return fail('NOT_READY', 'The bank list cannot be changed on this database yet.', 409);

  const code = bankCodeOf(String(params.code));
  const cur = await one<{ code: string; name: string; is_active: boolean }>(env, 'SELECT code, name, is_active FROM banks WHERE code = ?', code);
  if (!cur) return fail('NOT_FOUND', 'That bank is not on the list.', 404);
  const b = await request.json<{ name?: unknown; isActive?: unknown }>().catch(() => null);
  const name = b?.name === undefined ? cur.name : String(b.name).trim();
  if (!name || name.length > 60) return fail('VALIDATION', 'Enter a name of up to 60 characters.', 422, { name: 'Enter a name of up to 60 characters.' });
  const isActive = typeof b?.isActive === 'boolean' ? b.isActive : cur.is_active;
  if (await one(env, 'SELECT 1 AS x FROM banks WHERE lower(btrim(name)) = lower(?) AND code <> ?', name, code)) {
    return fail('CONFLICT', 'Another bank has that name.', 409, { name: 'Another bank has that name.' });
  }

  await run(env, 'UPDATE banks SET name = ?, is_active = ?, updated_at = ? WHERE code = ?', name, isActive, nowIso(), code);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'bank.update', entityTable: 'banks', entityId: code,
    before: { name: cur.name, isActive: cur.is_active }, after: { name, isActive } });
  return json({ ok: true });
};
