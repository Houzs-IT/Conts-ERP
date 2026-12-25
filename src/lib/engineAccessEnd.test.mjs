// node --test src/lib/engineAccessEnd.test.mjs. Security finding DC-02 (15 Dec 2026): when a person's access ends here
// the supply chain engine is told, with a one-minute statement signed by the shared secret and marked aud
// 'end-access', so their engine sessions end at once instead of running out up to 7 days later. Pinned:
//   · switching an office account off on Users (PATCH /api/users/:id) tells the engine, after the change is saved;
//   · the statement is signed and names the account's email; field accounts and owners (no engine) are skipped;
//   · a new job or a changed Permissions chart sends the person's new rights, and signing out ends this browser's
//     supply chain sign-in;
//   · an engine that refuses is logged, one that is down never fails the change, no engine configured sends nothing.
// A stand-in database and engine; synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// fieldAccess.ts uses TypeScript that type stripping cannot run (a parameter property); the Users handler only calls it
// for field logins, which these tests never patch, so a stand-in answers for it.
const FIELD_STUB = 'data:text/javascript,' + encodeURIComponent('export async function followLogin() { throw new Error("not a field login"); }');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (/\\/fieldAccess(\\.ts)?$/.test(s)) return { url: ${JSON.stringify(FIELD_STUB)}, shortCircuit: true };
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { endEngineAccess } = await import('../../functions/_lib/engineAccessEnd.ts');
const { signSession } = await import('../../functions/_lib/auth.ts');
const { onRequestPatch, onRequestDelete } = await import('../../functions/api/users/[id].ts');
const departments = await import('../../functions/api/departments/[id].ts');
const personAccess = await import('../../functions/api/users/[id]/access.ts');
const { onRequestPost: logOut } = await import('../../functions/api/auth/logout.ts');
const { sessionRef } = await import('../../functions/_lib/scmEngine.ts');

const SECRET = 'zztest-sso-secret-0123456789abcdef0123456789';
const SESSION_SECRET = 'zztest-session-secret-0123456789abcdef';
const ENGINE = 'https://engine.zztest.invalid';

/** Every statement the handler sends, in order, with a fetch marker between them. */
let log = [];
/** The invited person signs in between the check and the delete. */
let signedInMeanwhile = false;
const USERS = {
  'u-office': { role: 'operations_staff', is_active: 1, email: 'ZZTest.Clerk@zztest.invalid' },
  'u-owner': { role: 'owner', is_active: 1, email: 'zztest.owner@zztest.invalid' },
  'u-field': { role: 'housekeeper', is_active: 1, email: 'zztest.field@zztest.invalid' },
};
const env = {
  SCM_ENGINE_API: ENGINE + '/',
  SCM_ENGINE_SSO_SECRET: SECRET,
  SESSION_SECRET,
  TX: {
    unsafe: async (sql, args) => {
      log.push(sql.replace(/\s+/g, ' ').trim());
      if (/information_schema\.columns/.test(sql)) return [{ n: 1 }];
      if (/^SELECT u\.id, u\.email, u\.role/.test(sql.trim())) return [
        { id: 'u-boss', email: 'zztest.boss@zztest.invalid', role: 'management', department_side: 'both', department_id: null, position_id: null, kind: 'management' },
        { id: 'u-office', email: USERS['u-office'].email, role: 'operations_staff', department_side: 'both', department_id: 'd-desk', position_id: null, kind: 'staff' },
        { id: 'u-field', email: USERS['u-field'].email, role: 'housekeeper', department_side: 'both', department_id: 'd-clean', position_id: null, kind: 'cleaning' },
      ];
      if (/^SELECT u\.id, u\.full_name, u\.department_id/.test(sql.trim())) return [{
        id: args[0], full_name: 'ZZTEST Clerk', department_id: 'd-desk', position_id: null, dept_name: 'ZZTEST Desk', kind: 'staff', dept_side: 'both', pos_name: null, department_side: 'both', own_side: 'both',
      }];
      if (/^SELECT scope, scope_id, area, level FROM access_rules$/.test(sql.trim())) return [{ scope: 'department', scope_id: 'd-desk', area: 'scSales', level: 'view' }];
      if (/SELECT email, role FROM users WHERE id = \$1/.test(sql)) return USERS[args[0]] ? [USERS[args[0]]] : [];
      // Departments: a Cleaning department (d-clean) that still holds an office account, and an office one (d-desk).
      if (/FROM departments d ORDER BY/.test(sql)) return [
        { id: 'd-clean', name: 'ZZTEST Cleaning', kind: 'cleaning', side: 'both', sort: 1, head_count: 2 },
        { id: 'd-desk', name: 'ZZTEST Desk', kind: 'staff', side: 'both', sort: 2, head_count: 1 },
      ];
      if (/FROM positions p ORDER BY/.test(sql)) return [];
      if (/SELECT id, email, role, is_active FROM users WHERE/.test(sql)) {
        return args[0] === 'd-clean'
          ? [{ id: 'u-office', email: USERS['u-office'].email, role: 'operations_staff', is_active: 1 }, { id: 'u-field', email: USERS['u-field'].email, role: 'housekeeper', is_active: 1 }]
          : [{ id: 'u-office', email: USERS['u-office'].email, role: 'operations_staff', is_active: 1 }];
      }
      if (/SELECT email, full_name, role, must_change_password, last_login_at FROM users/.test(sql)) {
        const invited = { 'u-invited': { must_change_password: 1, last_login_at: null }, 'u-office': { must_change_password: 0, last_login_at: '2026-01-01' } }[args[0]];
        return invited ? [{ email: 'zztest.invited@zztest.invalid', full_name: 'ZZTEST Invited', role: 'operations_staff', ...invited }] : [];
      }
      if (/SELECT id FROM users WHERE id = \$1 AND last_login_at IS NULL FOR UPDATE/.test(sql)) return signedInMeanwhile ? [] : [{ id: args[0] }];
      if (/SELECT role, is_active, manager_id, full_name, email/.test(sql)) {
        const u = USERS[args[0]];
        return u ? [{ ...u, manager_id: null, full_name: 'ZZTEST Person', phone: null, department_id: null, position_id: null, department: null, position: null, side: 'both' }] : [];
      }
      return [];
    },
  },
};

const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));

async function withEngine(fn, answer = () => new Response('{"ok":true}')) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); log.push('<fetch>'); return answer(); };
  try { await fn(); } finally { globalThis.fetch = real; }
  return calls;
}

async function asBoss(url, method, body) {
  const token = await signSession(SESSION_SECRET, { userId: 'u-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  return new Request(url, { method, headers: { 'content-type': 'application/json', cookie: `tc_session=${token}` }, body: JSON.stringify(body) });
}

async function patch(id, body) {
  const token = await signSession(SESSION_SECRET, { userId: 'u-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const request = new Request(`https://erp.zztest.invalid/api/users/${id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', cookie: `tc_session=${token}` }, body: JSON.stringify(body),
  });
  return onRequestPatch({ request, env, params: { id } });
}

test('switching an office account off on Users ends its engine access, after the change is saved', async () => {
  log = [];
  const calls = await withEngine(async () => {
    const res = await patch('u-office', { isActive: false });
    assert.equal(res.status, 200);
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${ENGINE}/api/conts-sso/end`);
  const saved = log.findIndex(s => /^UPDATE users SET is_active/.test(s));
  assert.ok(saved >= 0 && saved < log.indexOf('<fetch>'), 'the engine is told only after the account is switched off');
  const { statement } = JSON.parse(calls[0].init.body);
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(statement.split('.')[0])));
  assert.equal(claims.email, 'zztest.clerk@zztest.invalid');
});

test('switching an account off ends its sign-ins and AI app connections for good', async () => {
  log = [];
  await withEngine(async () => { assert.equal((await patch('u-office', { isActive: false })).status, 200); });
  assert.ok(log.some(s => /^UPDATE users SET sessions_revoked_at/.test(s)));
  assert.ok(log.some(s => /^UPDATE mcp_tokens SET revoked_at/.test(s)));
});

test('an edit that keeps the account on leaves the engine alone', async () => {
  const calls = await withEngine(async () => { assert.equal((await patch('u-office', { fullName: 'ZZTEST Renamed' })).status, 200); });
  assert.equal(calls.length, 0);
});

test('the statement is signed with the shared secret, marked end-access, and lives under a minute', async () => {
  const calls = await withEngine(() => endEngineAccess(env, 'u-office'));
  assert.equal(calls.length, 1);
  const [body, sig] = JSON.parse(calls[0].init.body).statement.split('.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify('HMAC', key, fromB64url(sig), new TextEncoder().encode(body)));
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  assert.equal(claims.aud, 'end-access');
  assert.ok(claims.exp > Date.now() && claims.exp <= Date.now() + 60_000);
});

test('field accounts and owners never reach the engine, so nothing is sent for them', async () => {
  const calls = await withEngine(async () => {
    await endEngineAccess(env, 'u-field');
    await endEngineAccess(env, 'u-x', { email: 'zztest.owner@zztest.invalid', role: 'owner' });
  });
  assert.equal(calls.length, 0);
});

test('an engine refusal is logged; an engine that is down never fails the change', async () => {
  const warned = [];
  const realWarn = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    await withEngine(() => endEngineAccess(env, 'u-office'), () => new Response('{}', { status: 401 }));
    assert.ok(warned.some(w => /refused \(401\)/.test(w)));
    await withEngine(() => endEngineAccess(env, 'u-office'), () => { throw new Error('ZZTEST engine down'); });
    assert.ok(warned.some(w => /failed/.test(w)));
  } finally { console.warn = realWarn; }
});

test('no engine on this environment: nothing is sent', async () => {
  const calls = await withEngine(() => endEngineAccess({ TX: env.TX }, 'u-office'));
  assert.equal(calls.length, 0);
});

test('a department save that re-roles an office member into a field role ends their engine access, after the save', async () => {
  log = [];
  const calls = await withEngine(async () => {
    const res = await departments.onRequestPatch({ request: await asBoss('https://erp.zztest.invalid/api/departments/d-clean', 'PATCH', { name: 'ZZTEST Cleaning 2' }), env, params: { id: 'd-clean' } });
    assert.equal(res.status, 200);
  });
  assert.equal(calls.length, 1, 'only the office member; the field login never had the engine');
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(JSON.parse(calls[0].init.body).statement.split('.')[0])));
  assert.equal(claims.email, 'zztest.clerk@zztest.invalid');
  const saved = log.findIndex(s => /^UPDATE users SET role = /.test(s));
  assert.ok(saved >= 0 && saved < log.indexOf('<fetch>'), 'the engine is told only after the re-role');
});

test('a department save that keeps people on office roles leaves the engine alone', async () => {
  const calls = await withEngine(async () => {
    const res = await departments.onRequestPatch({ request: await asBoss('https://erp.zztest.invalid/api/departments/d-desk', 'PATCH', { name: 'ZZTEST Desk 2' }), env, params: { id: 'd-desk' } });
    assert.equal(res.status, 200);
  });
  assert.equal(calls.length, 0);
});

test('a changed sign-in email renames the engine account', async () => {
  const calls = await withEngine(async () => { assert.equal((await patch('u-office', { email: 'zztest.new@zztest.invalid' })).status, 200); });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${ENGINE}/api/conts-sso/rename`);
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(JSON.parse(calls[0].init.body).statement.split('.')[0])));
  assert.deepEqual([claims.aud, claims.email, claims.new_email], ['rename-account', 'zztest.clerk@zztest.invalid', 'zztest.new@zztest.invalid']);
});

test("an owner's email is not changed on Users", async () => {
  log = [];
  const res = await patch('u-owner', { email: 'zztest.other@zztest.invalid' });
  assert.equal(res.status, 422);
  assert.ok(!log.some(s => /^UPDATE users/.test(s)));
});

test('an invitation is cancelled only for an account that has never signed in', async () => {
  const cancel = async id => onRequestDelete({ request: await asBoss(`https://erp.zztest.invalid/api/users/${id}`, 'DELETE', {}), env, params: { id } });
  log = [];
  assert.equal((await cancel('u-office')).status, 409);
  assert.ok(!log.some(s => /^DELETE FROM users/.test(s)));
  signedInMeanwhile = true;
  assert.equal((await cancel('u-invited')).status, 409);
  assert.ok(!log.some(s => /^(DELETE FROM users|UPDATE owners|INSERT INTO audit)/.test(s)), 'nothing is written for somebody who just signed in');
  signedInMeanwhile = false;
  assert.equal((await cancel('u-invited')).status, 200);
  assert.ok(log.some(s => /^DELETE FROM users/.test(s)));
});

const claimsOf = call => JSON.parse(new TextDecoder().decode(fromB64url(JSON.parse(call.init.body).statement.split('.')[0])));

test('a new job sends the new rights after the save, and signs nobody out', async () => {
  log = [];
  const calls = await withEngine(async () => { assert.equal((await patch('u-office', { departmentId: 'd-desk' })).status, 200); });
  assert.deepEqual(calls.map(c => c.url), [`${ENGINE}/api/conts-sso/rights`]);
  const claims = claimsOf(calls[0]);
  assert.equal(claims.aud, 'rights');
  assert.deepEqual(claims.people.map(p => p.email), ['zztest.clerk@zztest.invalid']);
  assert.equal(claims.people[0].access.scSales, 'view');
  assert.equal(claims.people[0].access.scProcurement, 'none');
  const saved = log.findIndex(s => /^UPDATE users SET department_id/.test(s));
  assert.ok(saved >= 0 && saved < log.indexOf('<fetch>'), 'the engine is told only after the job is saved');
});

test("one person's own setting on the Permissions chart sends that person's rights", async () => {
  const calls = await withEngine(async () => {
    const res = await personAccess.onRequestPut({ request: await asBoss('https://erp.zztest.invalid/api/users/u-office/access', 'PUT', { resetAll: true }), env, params: { id: 'u-office' } });
    assert.equal(res.status, 200);
  });
  assert.deepEqual(calls.map(c => claimsOf(c).people.map(p => p.email)), [['zztest.clerk@zztest.invalid']]);
});

test('a department moved to one side of the business sends the rights of every office account, not the cleaners', async () => {
  const calls = await withEngine(async () => {
    const res = await departments.onRequestPatch({ request: await asBoss('https://erp.zztest.invalid/api/departments/d-desk', 'PATCH', { side: 'conts' }), env, params: { id: 'd-desk' } });
    assert.equal(res.status, 200);
  });
  assert.deepEqual(claimsOf(calls[0]).people.map(p => p.email), ['zztest.boss@zztest.invalid', 'zztest.clerk@zztest.invalid']);
});

test("signing out ends this browser's supply chain sign-in, named by a fingerprint of its session", async () => {
  const signedInAs = async who => {
    const token = await signSession(SESSION_SECRET, { fullName: 'ZZTEST', ...who }, 1, 1);
    const later = [];
    const calls = await withEngine(async () => {
      const res = await logOut({ request: new Request('https://erp.zztest.invalid/api/auth/logout', { method: 'POST', headers: { cookie: `tc_session=${token}` } }), env, waitUntil: p => later.push(p) });
      assert.equal(res.status, 204);
      await Promise.all(later);
    });
    return calls;
  };
  const calls = await signedInAs({ userId: 'u-office', email: 'ZZTest.Clerk@zztest.invalid', role: 'operations_staff', sid: 'zztest-sid-1' });
  assert.deepEqual(calls.map(c => c.url), [`${ENGINE}/api/conts-sso/sign-out`]);
  const claims = claimsOf(calls[0]);
  assert.deepEqual([claims.aud, claims.email, claims.session], ['sign-out', 'zztest.clerk@zztest.invalid', await sessionRef('zztest-sid-1')]);
  assert.ok(!JSON.stringify(claims).includes('zztest-sid-1'), 'the session id itself never leaves');
  assert.equal((await signedInAs({ userId: 'u-field', email: 'zztest.field@zztest.invalid', role: 'housekeeper', sid: 'zztest-sid-2' })).length, 0);
});
