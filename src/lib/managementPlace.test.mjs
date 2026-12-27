// node --test src/lib/managementPlace.test.mjs. Another management account's department, position and role are
// changed only by that person (functions/api/users/[id].ts, departments). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const A = await import('../../functions/_lib/auth.ts');
const U = await import('../../functions/api/users/[id].ts');
const P = await import('../../functions/api/departments/positions/[id].ts');
const R = await import('../../functions/_lib/accessRules.ts');

const other = { role: 'management', is_active: 1, manager_id: null, full_name: 'ZZTEST Other', email: 'zzother@example.test', phone: null, department_id: 'ZZD-M', position_id: 'ZZP-1', department: 'ZZTEST Management', position: 'ZZTEST Director', side: 'both' };
function world(rules) {
  const ran = [];
  const unsafe = async (sql, params) => {
    ran.push(sql);
    for (const [re, rows] of rules) if (re.test(sql)) return rows;
    return /information_schema|to_regclass/.test(sql) ? [{ n: 1 }] : [];
  };
  return { ran, env: { SESSION_SECRET: 'ZZTEST-secret', TX: { unsafe } } };
}
async function ask(handler, env, id, method, body) {
  const token = await A.signSession('ZZTEST-secret', { userId: 'ZZ-ME', email: 'zzme@example.test', role: 'management', fullName: 'ZZTEST Me' }, 1, 1);
  const request = new Request('https://erp.example/api/x', { method, headers: { cookie: `tc_session=${token}` }, body: JSON.stringify(body) });
  const res = await handler({ request, env, params: { id } });
  return { status: res.status, body: await res.json() };
}
const departments = [[/FROM departments/, [{ id: 'ZZD-S', name: 'ZZTEST Office', kind: 'staff', side: 'both', sort: 1 }]], [/FROM positions/, []]];

test('moving another management account to a staff department is refused and nothing is written', async () => {
  const { env, ran } = world([[/SELECT role, is_active, manager_id/, [other]], ...departments, [/count\(\*\) AS n FROM users/, [{ n: 3 }]]]);
  const r = await ask(U.onRequestPatch, env, 'ZZ-OTHER', 'PATCH', { departmentId: 'ZZD-S' });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.message, R.THEIR_OWN_PLACE);
  assert.equal(ran.filter(s => /UPDATE users/.test(s)).length, 0);
});

test('a position that another management account holds is not deleted from under them', async () => {
  const { env, ran } = world([[/role = 'management'/, [{ n: 1 }]], [/count\(\*\) AS n FROM users/, [{ n: 1 }]],
    [/FROM positions/, [{ id: 'ZZP-1', department_id: 'ZZD-M', name: 'ZZTEST Director', sort: 1 }]], [/FROM departments/, [{ id: 'ZZD-M', name: 'ZZTEST Management', kind: 'management', side: 'both', sort: 1 }]]]);
  const r = await ask(P.onRequestDelete, env, 'ZZP-1', 'DELETE', { moveTo: { positionId: null } });
  assert.equal(r.status, 403);
  assert.equal(ran.filter(s => /UPDATE users|DELETE FROM positions/.test(s)).length, 0);
});
