// Staff emails (finance, 11 Dec 2026; 0467): finance's own email for a staff member comes before their sign-in email.
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { FULL_KEY } from './petty-cash-routes';
import { listStaffEmailsHandler, putStaffEmailHandler, staffEmailsOf } from './staff-emails';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */
const CO = 1;
const world = () => publicTablesOnly(fakeSb({
  staff_emails: [],
  conts_staff: [
    { id: 'u-yj', full_name: 'Lim Yen Jun', email: 'yj@theconts.com', department_id: 'clean', active: true },
    { id: 'u-fong', full_name: 'Fong', email: '', department_id: 'reno', active: true },
    { id: 'u-gone', full_name: 'Left', email: 'left@theconts.com', department_id: null, active: false },
  ],
  conts_departments: [{ id: 'clean', name: 'Cleaning' }, { id: 'reno', name: 'Renovation' }],
}), ['conts_staff', 'conts_departments']);
const appFor = (sb: ReturnType<typeof world>, perms: string[] = [FULL_KEY]) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Anson', permissions_set: new Set(perms) }); await next(); });
  a.get('/staff-emails', listStaffEmailsHandler);
  a.put('/staff-email/:userId', putStaffEmailHandler);
  return a;
};
const put = (a: Hono<any>, id: string, email: unknown) => a.request(`/staff-email/${id}`, { method: 'PUT', body: JSON.stringify({ email }), headers: { 'content-type': 'application/json' } });

describe('staff emails', () => {
  test('the sign-in email until finance saves one; saved, it comes first; cleared, the sign-in one again', async () => {
    const sb = world();
    const a = appFor(sb);
    const list = async () => ((await (await a.request('/staff-emails')).json()) as any).staff;
    expect(await list()).toEqual([
      { userId: 'u-fong', name: 'Fong', department: 'Renovation', email: null, source: null },
      { userId: 'u-yj', name: 'Lim Yen Jun', department: 'Cleaning', email: 'yj@theconts.com', source: 'login' },
    ]);
    expect((await put(a, 'u-yj', ' sample.staff1@gmail.com ')).status).toBe(200);
    expect(sb.tables.staff_emails).toEqual([expect.objectContaining({ company_id: CO, user_id: 'u-yj', email: 'sample.staff1@gmail.com', updated_by: 'Anson' })]);
    expect((await staffEmailsOf(sb, CO)).get('u-yj')).toEqual({ email: 'sample.staff1@gmail.com', source: 'finance' });
    expect((await list())[1]).toMatchObject({ email: 'sample.staff1@gmail.com', source: 'finance' });
    expect((await put(a, 'u-yj', '')).status).toBe(200);
    expect(sb.tables.staff_emails).toEqual([]);
    expect((await list())[1]).toMatchObject({ email: 'yj@theconts.com', source: 'login' });
  });

  test('not an email is refused; without Ledger full nothing is read or saved', async () => {
    const sb = world();
    expect((await put(appFor(sb), 'u-fong', 'fong at gmail')).status).toBe(422);
    expect((await put(appFor(sb, []), 'u-fong', 'sample.staff2@gmail.com')).status).toBe(403);
    expect((await appFor(sb, []).request('/staff-emails')).status).toBe(403);
    expect(sb.tables.staff_emails).toEqual([]);
  });
});
