import { type Env, one, run, json, fail, audit, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { banks, banksInUse, banksReady, mayEditBanks } from '../../_lib/banks';
import { bankCodeOf, bankCodeProblem } from '../../_lib/bankList';

/** GET /api/banks — the bank list an owner's payout account is picked from (Owners > Banks; chew, 2 Dec 2026), hidden
 *  banks too, each with how many owners and other accounts are paid through it (inUse). `ready` is false before
 *  migration 0420: the fixed list is returned and it cannot be changed. `mayEdit`: whoever may change payout details. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const [ready, list] = await Promise.all([banksReady(env), banks(env)]);
  const used = await banksInUse(env);
  return json({ ready, mayEdit: mayEditBanks(session), data: list.map(b => ({ ...b, inUse: used[b.code] ?? 0 })) });
};

/** POST /api/banks { code, name } — a new bank, listed last. The code is what is saved on the owner (MBBE), so it never
 *  changes once added; the name, which the screens and the payouts Excel print, can. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayEditBanks(session)) return fail('FORBIDDEN', 'Only people who may change owners\' payout details can change the bank list.', 403);
  if (!(await banksReady(env))) return fail('NOT_READY', 'The bank list cannot be changed on this database yet.', 409);

  const b = await request.json<{ code?: unknown; name?: unknown }>().catch(() => null);
  const code = bankCodeOf(String(b?.code ?? ''));
  const name = String(b?.name ?? '').trim();
  const fields: Record<string, string> = {};
  const codeProblem = bankCodeProblem(code);
  if (codeProblem) fields.code = codeProblem;
  if (!name || name.length > 60) fields.name = 'Enter a name of up to 60 characters.';
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the bank\'s code and name.', 422, fields);
  if (await one(env, 'SELECT 1 AS x FROM banks WHERE code = ?', code)) {
    return fail('CONFLICT', 'That code is already on the list.', 409, { code: 'Already on the list. Show it again if it is hidden.' });
  }
  if (await one(env, 'SELECT 1 AS x FROM banks WHERE lower(btrim(name)) = lower(?)', name)) {
    return fail('CONFLICT', 'A bank with that name is already on the list.', 409, { name: 'Another bank has that name.' });
  }
  const next = await one<{ n: number }>(env, 'SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM banks');
  const now = nowIso();
  await run(env, 'INSERT INTO banks (code, name, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, true, ?, ?)',
    code, name, Number(next?.n ?? 10), now, now);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'bank.create', entityTable: 'banks', entityId: code, after: { name } });
  return json({ code }, 201);
};
