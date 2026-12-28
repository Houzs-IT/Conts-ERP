// node --test src/lib/signInAccount.test.mjs. Walk W8-36 (26 Dec 2026): the first screen after signing in had no Demo
// button and showed "Office staff" instead of the person's department until a reload, because the sign-in answer
// carried fewer account details than GET /api/auth/session. Both now come from accountDetails (functions/_lib/signIn.ts).
// Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const S = await import('../../functions/_lib/signIn.ts');
const A = await import('../../functions/_lib/auth.ts');
const session = await import('../../functions/api/auth/session.ts');

const USER = { id: 'zz-u1', email: 'zztest.sales@theconts.com', full_name: 'ZZTEST Sales', role: 'operations_staff', must_change_password: 0, locale: 'en-MY' };

/** A database that knows one salesperson in the Sales department; every other read finds nothing (the defaults). */
const env = {
  SESSION_SECRET: 'zztest-secret-not-a-real-one',
  TX: {
    unsafe: async (sql) => {
      if (/FROM users u LEFT JOIN departments d/.test(sql)) return [{ side: 'both', extra: '', department_id: 'zz-d1', department: 'Sales', position_id: 'zz-p1', kind: 'staff' }];
      if (/FROM departments WHERE id/.test(sql)) return [{ name: 'Sales' }];
      if (/FROM users WHERE id = \$\d+ AND is_active = 1/.test(sql)) return [USER];
      return [];
    },
  },
};

test('the sign-in answer carries the same account details as a reload of the session', async () => {
  const signIn = await S.completeSignIn(env, new Request('http://localhost/api/auth/login', { method: 'POST' }), USER, await A.securitySettings(env), 'password', true);
  assert.equal(signIn.status, 200);
  const token = /tc_session=([^;]+)/.exec(signIn.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(token, 'the sign-in sets the session cookie');
  const signedIn = (await signIn.json()).user;

  const reload = await session.onRequestGet({ request: new Request('http://localhost/api/auth/session', { headers: { cookie: `tc_session=${token}` } }), env });
  assert.equal(reload.status, 200);
  const reloaded = (await reload.json()).user;

  assert.deepEqual(Object.keys(signedIn).sort(), Object.keys(reloaded).sort());
  assert.deepEqual(signedIn, reloaded);
  // The two the walker saw missing: the Demo switch (a salesperson may use it) and the department behind the role label.
  assert.deepEqual(signedIn.demo, { allowed: true, on: false });
  assert.equal(signedIn.department, 'Sales');
});

test('every door that signs someone in builds the person with accountDetails, none by hand', () => {
  const read = (path) => readFileSync(new URL(`../../functions/${path}`, import.meta.url), 'utf8');
  for (const path of ['_lib/signIn.ts', 'api/auth/session.ts', 'api/auth/reset-password.ts']) {
    const src = read(path);
    assert.ok(/user: await accountDetails\(/.test(src), `${path} builds the person with accountDetails`);
    assert.ok(!/user: \{\s*id: user\.id/.test(src), `${path} builds no person of its own`);
  }
});
