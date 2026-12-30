// node --test src/lib/connectNotify.test.mjs. Houzs Connect is told when an account's password changes or it is switched
// off (functions/_lib/connectNotify.ts). Nothing leaves this test: fetch is replaced. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/connectNotify.ts');

const who = { email: 'ZZTest@Example.com', role: 'operations_staff' };
async function send(env, host, person = who, answer = () => Promise.resolve(new Response('', { status: 200 }))) {
  const calls = [], kept = [], real = globalThis.fetch, warn = console.warn, logged = [];
  globalThis.fetch = (url, init) => { calls.push({ url, init }); return answer(); };
  console.warn = (...a) => logged.push(a.join(' '));
  try {
    C.tellConnect({ env, request: new Request(`https://${host}/api/x`), waitUntil: p => kept.push(p) }, person);
    await Promise.all(kept);
  } finally { globalThis.fetch = real; console.warn = warn; }
  return { calls, logged };
}

test('the email is sent with Connect\'s own key to the set address, without the person waiting', async () => {
  const { calls, logged } = await send({ CONNECT_LOGIN_KEY: 'ZZTEST-key' }, 'erp.zzconts.my');
  assert.equal(calls[0].url, 'https://chat.houzscentury.com/api/erp/password-changed');
  assert.equal(calls[0].init.headers.authorization, 'Bearer ZZTEST-key');
  assert.deepEqual(JSON.parse(calls[0].init.body), { email: 'zztest@example.com' });
  assert.deepEqual(logged, []);
  const other = await send({ CONNECT_LOGIN_KEY: 'ZZTEST-key', CONNECT_BASE_URL: 'https://chat.zz.my/' }, 'erp.zzconts.my');
  assert.equal(other.calls[0].url, 'https://chat.zz.my/api/erp/password-changed');
});

test('a refusal or no answer is one log line and never an error', async () => {
  for (const answer of [() => Promise.resolve(new Response('', { status: 404 })), () => Promise.reject(new Error('ZZTEST down'))]) {
    const { logged } = await send({ CONNECT_LOGIN_KEY: 'ZZTEST-key' }, 'erp.zzconts.my', who, answer);
    assert.equal(logged.length, 1);
  }
});

test('nothing is sent from a local or test address, without the key, or for an account Connect never has', async () => {
  const env = { CONNECT_LOGIN_KEY: 'ZZTEST-key' };
  for (const [e, host, person] of [[env, 'localhost:8788'], [env, '127.0.0.1'], [env, 'erp.example'], [{}, 'erp.zzconts.my'],
    [env, 'erp.zzconts.my', { ...who, role: 'owner' }], [env, 'erp.zzconts.my', { email: 'zz1@no-email.invalid', role: 'housekeeper' }]]) {
    assert.equal((await send(e, host, person)).calls.length, 0);
  }
});

test('every place that changes a password or ends an account says so', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['auth/change-password.ts', 'auth/reset-password.ts', 'account/[[path]].ts', 'users/[id]/security.ts', 'users/[id].ts']) {
    assert.match(await readFile(new URL(`../../functions/api/${f}`, import.meta.url), 'utf8'), /tellConnect\(\{ env, request, waitUntil \}/, f);
  }
});
