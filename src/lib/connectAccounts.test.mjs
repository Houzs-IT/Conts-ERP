// node --test src/lib/connectAccounts.test.mjs. Which Conts accounts Houzs Connect is given (functions/api/connect).
// Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const A = await import('../../functions/_lib/auth.ts');
const List = await import('../../functions/api/connect/users.ts');
const Check = await import('../../functions/api/connect/verify-login.ts');

const KEY = 'zztest-connect-key';
const PASSWORD = 'ZZTEST-Pass-1';
const password_hash = await A.hashPassword(PASSWORD);
const account = o => ({ id: 'ZZ1', email: 'zztest@example.test', full_name: 'ZZTEST', password_hash, role: 'operations_staff', failed_attempts: 0, locked_until: null, is_active: 1, must_change_password: 0, totp_enabled_at: null, phone: null, department: null, position: null, ...o });
const envWith = rows => ({
  CONNECT_LOGIN_KEY: KEY, SESSION_SECRET: 'zztest-secret',
  TX: { unsafe: async sql => (/FROM users/.test(sql) && !/count\(/i.test(sql) ? rows : /failed_attempts = CASE/.test(sql) ? [{ failed_attempts: 1, locked_until: null }] : /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : []) },
});
const ask = async (row, body = { email: row.email, password: PASSWORD }) => {
  const request = new Request('https://erp.example/api/connect/verify-login', { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await Check.onRequestPost({ request, env: envWith([row]) });
  return { status: r.status, body: await r.json() };
};

test('an owner is listed as not active, so Connect switches the account off; staff are as they are', async () => {
  const request = new Request('https://erp.example/api/connect/users', { headers: { authorization: `Bearer ${KEY}` } });
  const r = await List.onRequestGet({ request, env: envWith([account({ role: 'owner', email: 'o@example.test' }), account({}), account({ email: 'off@example.test', is_active: 0 })]) });
  const { users } = await r.json();
  assert.deepEqual(users.map(u => u.active), [false, true, false]);
});

test('office staff sign in; an owner, a field worker and an unchanged temporary password do not', async () => {
  assert.equal((await ask(account({}))).status, 200);
  for (const [row, code] of [[{ role: 'owner' }, 'FORBIDDEN'], [{ role: 'housekeeper' }, 'PIN_SIGN_IN'], [{ role: 'renovator' }, 'PIN_SIGN_IN'], [{ must_change_password: 1 }, 'PASSWORD_CHANGE_REQUIRED'], [{ role: 'owner', totp_enabled_at: '2026-01-01' }, 'FORBIDDEN']]) {
    const r = await ask(account(row));
    assert.deepEqual([r.status, r.body.error.code], [403, code]);
  }
  const wrong = await ask(account({ role: 'owner' }), { email: 'zztest@example.test', password: 'ZZTEST-wrong' });
  assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS', 'a wrong password says nothing about the account');
});

test('wrong tries are counted against the person\'s own network when Connect names it', async () => {
  const run = async headers => {
    const ran = [];
    const env = envWith([account({})]);
    const real = env.TX.unsafe;
    env.TX.unsafe = async (sql, params) => { ran.push({ sql, params }); return /count\(\*\) AS n FROM login_events/.test(sql) ? [{ n: 30 }] : real(sql, params); };
    const request = new Request('https://erp.example/api/connect/verify-login', { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'cf-connecting-ip': '192.0.2.1', ...headers }, body: JSON.stringify({ email: 'zztest@example.test', password: PASSWORD }) });
    const r = await Check.onRequestPost({ request, env });
    return { status: r.status, counted: ran.find(x => /FROM login_events/.test(x.sql)).params };
  };
  // 30 recent wrong tries: past what one person's network is allowed, well within what Connect's own server is.
  const server = await run({});
  assert.equal(server.status, 200);
  assert.ok(server.counted.includes('192.0.2.1'));
  const person = await run({ 'x-client-ip': '203.0.113.9' });
  assert.equal(person.status, 429);
  assert.ok(person.counted.includes('203.0.113.9'));
  assert.ok((await run({ 'x-client-ip': 'not an address' })).counted.includes('192.0.2.1'));
});
