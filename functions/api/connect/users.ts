import { type Env, all, json, fail } from '../../_lib/db';
import { timingSafeEqualStr } from '../../_lib/auth';
import { userJobReady } from '../../_lib/userJob';

/**
 * GET /api/connect/users — Houzs Connect (the company chat) reads every Conts account here once a day, so Conts
 * staff appear in its internal chat and leavers are switched off. Called by Connect's server, never a browser:
 * the caller proves itself with CONNECT_LOGIN_KEY as a Bearer token, like verify-login. Unset, every call is
 * refused. Read-only; no password or secret fields.
 *
 * An owner is a customer, not staff, so their portal login is always given as not active: Connect then never adds
 * them, and switches off one it added before. Leaving them out would not, because Connect leaves a person who is
 * missing from the list as they are.
 *
 *   → { ok: true, users: [{ email, name, role, position, department, phone, active }] }
 */
type Row = { email: string; full_name: string; role: string; phone: string | null; department: string | null; position: string | null; is_active: number };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const key = (env.CONNECT_LOGIN_KEY ?? '').trim();
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!key || !given || !timingSafeEqualStr(given, key)) return fail('UNAUTHENTICATED', 'Not allowed.', 401);

  const job = await userJobReady(env);
  const rows = await all<Row>(env, `SELECT email, full_name, role, phone, ${job ? 'department, position' : 'NULL AS department, NULL AS position'}, is_active FROM users ORDER BY created_at`);
  const users = rows.map(r => ({
    email: r.email, name: r.full_name, role: r.role, position: r.position ?? null, department: r.department ?? null, phone: r.phone ?? null, active: !!r.is_active && r.role !== 'owner',
  }));
  return json({ ok: true, users }, 200, { 'cache-control': 'no-store' });
};
