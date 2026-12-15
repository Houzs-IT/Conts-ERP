// node --test src/lib/engineAccessEnd.test.mjs. Security finding DC-02 (15 Dec 2026): ending a person's sessions here
// (switched off on Users, "Sign out everywhere", a temporary password, a password reset) now tells the supply chain
// engine too, with a one-minute statement signed by the shared secret and marked aud 'end-access', so their engine
// sessions end at once instead of running out up to 7 days later. "Sign out the others" keeps this browser's engine
// screens. A stand-in database and engine; synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { revokeSessions } = await import('../../functions/_lib/auth.ts');

const SECRET = 'zztest-sso-secret-0123456789abcdef0123456789';
const ENGINE = 'https://engine.zztest.invalid';

/** A database that has migrations 0055 and 0106 and one user. */
const env = {
  SCM_ENGINE_API: ENGINE + '/',
  SCM_ENGINE_SSO_SECRET: SECRET,
  TX: {
    unsafe: async (sql, args) => {
      if (/information_schema\.columns/.test(sql)) return [{ n: 1 }];
      if (/SELECT email FROM users WHERE id = \$1/.test(sql)) return args[0] === 'u-zz' ? [{ email: 'ZZTest.Clerk@zztest.invalid' }] : [];
      return [];
    },
  },
};

const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));

async function withEngine(fn) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response('{"ok":true}'); };
  try { await fn(); } finally { globalThis.fetch = real; }
  return calls;
}

test('ending every session here ends the engine access too, with a signed end-access statement', async () => {
  const calls = await withEngine(() => revokeSessions(env, 'u-zz'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${ENGINE}/api/conts-sso/end`);
  const { statement } = JSON.parse(calls[0].init.body);
  const [body, sig] = statement.split('.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify('HMAC', key, fromB64url(sig), new TextEncoder().encode(body)));
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  assert.equal(claims.aud, 'end-access');
  assert.equal(claims.email, 'zztest.clerk@zztest.invalid');
  assert.ok(claims.exp > Date.now() && claims.exp <= Date.now() + 60_000);
});

test('"sign out the others" keeps this browser, so it leaves the engine alone', async () => {
  const calls = await withEngine(() => revokeSessions(env, 'u-zz', 'this-browser'));
  assert.equal(calls.length, 0);
});

test('an engine that is down never fails the change here', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('ZZTEST engine down'); };
  try { assert.equal(await revokeSessions(env, 'u-zz'), true); } finally { globalThis.fetch = real; }
});

test('no engine on this environment: nothing is sent', async () => {
  const calls = await withEngine(() => revokeSessions({ TX: env.TX }, 'u-zz'));
  assert.equal(calls.length, 0);
});
