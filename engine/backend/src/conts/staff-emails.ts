// Conts only (not part of Houzs's code): Staff emails — finance's own record of each staff member's email (finance,
// 11 Dec 2026: "a setup for staff email for us to refer", shown on Payment vouchers beside the requester; 0467).
// Saved here, it is used before the email the person signs in with.
//   GET /accounting/staff-emails            every active staff member, the email and where it is from (Ledger full)
//   PUT /accounting/staff-email/:userId     { email }  save it; an empty email goes back to the sign-in one (Ledger full)
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { FULL_KEY } from './petty-cash-routes';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;

export type StaffEmail = { email: string; source: 'finance' | 'login' };
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const forbid = (c: Ctx) => c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);

/** Each staff member's email, by user id: finance's own (scm.staff_emails), else the one they sign in with. */
export async function staffEmailsOf(sb: Db, companyId: number): Promise<Map<string, StaffEmail>> {
  const [{ data: staff }, { data: own }] = await Promise.all([
    sb.schema('public').from('conts_staff').select('id, email'),
    sb.from('staff_emails').select('user_id, email').eq('company_id', companyId),
  ]);
  const out = new Map<string, StaffEmail>();
  for (const s of (staff ?? []) as Array<{ id: string; email: string | null }>) {
    const e = String(s.email ?? '').trim();
    if (e) out.set(String(s.id), { email: e, source: 'login' });
  }
  for (const o of (own ?? []) as Array<{ user_id: string; email: string }>) out.set(String(o.user_id), { email: o.email, source: 'finance' });
  return out;
}

export const listStaffEmailsHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const [{ data: staff, error }, { data: depts }, emails] = await Promise.all([
    sb.schema('public').from('conts_staff').select('id, full_name, department_id, active'),
    sb.schema('public').from('conts_departments').select('id, name'),
    staffEmailsOf(sb, co.companyId),
  ]);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const deptOf = new Map(((depts ?? []) as Array<{ id: string; name: string }>).map((d) => [String(d.id), d.name]));
  return c.json({
    staff: ((staff ?? []) as Array<{ id: string; full_name: string; department_id: string | null; active: boolean }>)
      .filter((s) => s.active)
      .map((s) => {
        const e = emails.get(String(s.id)) ?? null;
        return { userId: String(s.id), name: s.full_name, department: s.department_id ? deptOf.get(String(s.department_id)) ?? null : null,
          email: e?.email ?? null, source: e?.source ?? null };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
  });
};

export const putStaffEmailHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown> = {};
  try { body = (await c.req.json()) ?? {}; } catch { /* an empty body clears it */ }
  const email = String(body.email ?? '').trim();
  const sb = c.get('supabase');
  const userId = c.req.param('userId');
  if (!email) {
    const { error } = await sb.from('staff_emails').delete().eq('company_id', co.companyId).eq('user_id', userId);
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    return c.json({ ok: true });
  }
  if (email.length > 254 || !EMAIL.test(email)) return c.json({ error: 'validation', message: 'Enter an email such as name@example.com.' }, 422);
  const by = String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');
  const { error } = await sb.from('staff_emails').upsert({ company_id: co.companyId, user_id: userId, email, updated_by: by, updated_at: new Date().toISOString() },
    { onConflict: 'company_id,user_id' });
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};
