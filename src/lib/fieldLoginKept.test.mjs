// node --test src/lib/fieldLoginKept.test.mjs. EMP-026 (26 Dec 2026): a Renovation worker's phone login became an office
// login, so neither door let him in (the phone door takes field roles only, the office door needs a real email) and HR's
// new PIN refused him as "an office account". Saving or deleting a department rewrote every member's role from the
// department's kind, phone logins included. Now a department leaves phone logins alone, and a new PIN gives a stranded
// phone login (office role, no real email) back its field role. Real SQL on PGlite for the users rows; ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const A = await import('../../functions/_lib/auth.ts');
const D = await import('../../functions/api/departments/[id].ts');
const R = await import('../../functions/api/employees/renovators/[id]/access.ts');
const { PGlite } = await import('@electric-sql/pglite');

async function world(extraRows = []) {
  const db = new PGlite();
  await db.exec(`
    create table departments (id text primary key, name text, kind text, side text, sort int, updated_at text);
    create table positions (id text primary key, department_id text, name text, sort int);
    create table users (id text primary key, email text, full_name text, role text, department_id text, position_id text, department text,
      position text, side text, is_active int, employee_id text, password_hash text, must_change_password int, failed_attempts int,
      locked_until text, updated_at text);
    create table user_roles (user_id text, position_id text);
    create table access_rules (scope text, scope_id text, area text, level text);
    create table audit_log (id serial primary key, actor_id text, actor_label text, action text, entity_table text, entity_id text,
      before_state text, after_state text, source text, occurred_at text, on_behalf_of text);
    insert into departments values ('zzd-reno', 'ZZTEST Renovation', 'staff', 'both', 1, null), ('zzd-other', 'ZZTEST Office', 'staff', 'both', 2, null);
    insert into positions values ('zzp-sup', 'zzd-reno', 'ZZTEST Supervisor', 1);
    insert into users (id, email, full_name, role, department_id, position_id, side, is_active) values
      ('zz-worker', 'zz-worker@no-email.invalid', 'ZZTEST Worker', 'renovator', 'zzd-reno', 'zzp-sup', 'both', 1),
      ('zz-desk', 'zz.desk@zztest.invalid', 'ZZTEST Desk', 'finance_admin', 'zzd-reno', null, 'both', 1);
  `);
  for (const sql of extraRows) await db.exec(sql);
  const ran = [];
  const unsafe = async (sql, params) => {
    ran.push(sql);
    if (/information_schema|to_regclass/.test(sql)) return [{ n: 1 }];
    try { return (await db.query(sql, params ?? [])).rows; } catch { return []; }
  };
  return { db, ran, env: { SESSION_SECRET: 'ZZTEST-secret', TX: { unsafe } } };
}
async function ask(handler, env, id, method, body) {
  const token = await A.signSession('ZZTEST-secret', { userId: 'ZZ-ME', email: 'zzme@example.test', role: 'management', fullName: 'ZZTEST Me' }, 1, 1);
  const request = new Request('https://erp.example/api/x', { method, headers: { cookie: `tc_session=${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const res = await handler({ request, env, params: { id } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const roleOf = async (db, id) => (await db.query('select role from users where id = $1', [id])).rows[0]?.role;

test('saving a department brings office roles in line but leaves a phone login a phone login', async () => {
  const { db, env } = await world();
  const r = await ask(D.onRequestPatch, env, 'zzd-reno', 'PATCH', { name: 'ZZTEST Renovation 2' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await roleOf(db, 'zz-desk'), 'operations_staff'); // the old role still follows the department's kind
  assert.equal(await roleOf(db, 'zz-worker'), 'renovator');      // before: operations_staff, and EMP-026 was locked out
});

test('deleting a department moves its people, and a phone login keeps its role', async () => {
  const { db, env } = await world();
  const r = await ask(D.onRequestDelete, env, 'zzd-reno', 'DELETE', { moveTo: { departmentId: 'zzd-other', positionId: null } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rows = (await db.query("select id, role, department_id from users order by id")).rows;
  assert.deepEqual(rows, [
    { id: 'zz-desk', role: 'operations_staff', department_id: 'zzd-other' },
    { id: 'zz-worker', role: 'renovator', department_id: 'zzd-other' },
  ]);
});

const renovator = [
  `create table renovators (id text primary key, full_name text, employment_type text, phone text, user_id text, is_active int, brand_id int, updated_at text)`,
  `insert into renovators values ('zzr-1', 'ZZTEST Worker', 'internal', null, 'zz-worker', 1, null, null)`,
];

test('a new PIN gives a stranded phone login (office role, no real email) back its worker role', async () => {
  const { db, env } = await world([...renovator, `update users set role = 'operations_staff', employee_id = 'EMP-926' where id = 'zz-worker'`]);
  const r = await ask(R.onRequestPost, env, 'zzr-1', 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.employeeId, 'EMP-926');
  assert.match(String(r.body.pin), /^\d{6}$/);
  assert.equal(await roleOf(db, 'zz-worker'), 'renovator');
  const record = (await db.query("select after_state from audit_log where action = 'renovation.renovator_new_pin'")).rows[0];
  assert.match(record.after_state, /"roleWas":"operations_staff"/);
});

test('a real office account linked to the list is still refused, and nothing changes', async () => {
  const { db, env } = await world([...renovator, `update users set role = 'operations_staff', email = 'zz.real@zztest.invalid' where id = 'zz-worker'`]);
  const r = await ask(R.onRequestPost, env, 'zzr-1', 'POST', {});
  assert.equal(r.status, 403);
  assert.equal(await roleOf(db, 'zz-worker'), 'operations_staff');
});
