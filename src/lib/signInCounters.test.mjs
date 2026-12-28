// node --test src/lib/signInCounters.test.mjs. Sign-in limits hold when requests arrive together
// (functions/_lib/tries.ts, twoFactor.ts). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const T = await import('../../functions/_lib/twoFactor.ts');
const A = await import('../../functions/_lib/auth.ts');

/** The counter table as the database keeps it: each statement is applied whole, in the order it arrives. Nothing is in the
 *  sign-in record yet, as when every request of a burst reads it before any has written. */
function env() {
  const counts = new Map();
  const unsafe = async (sql, p) => {
    if (/INSERT INTO sign_in_counters/.test(sql)) { const n = (counts.get(p[0]) ?? 0) + 1; counts.set(p[0], n); return [{ n }]; }
    if (/SET n = GREATEST/.test(sql)) { counts.set(p[0], Math.max((counts.get(p[0]) ?? 0) - 1, 0)); return []; }
    if (/count\(\*\) AS n FROM (login_events|password_reset_tokens)/i.test(sql)) return [{ n: 0 }];
    return /information_schema/.test(sql) ? [{ n: 1 }] : [];
  };
  return { counts, env: { TX: { unsafe } } };
}
const from = ip => new Request('https://erp.example/api', { headers: { 'cf-connecting-ip': ip } });
const many = (n, f) => Promise.all(Array.from({ length: n }, f));

test('from one connection, only the allowed number of tries sent together are checked', async () => {
  const { env: e, counts } = env();
  const tries = await many(50, () => T.takeAddressTry(e, from('203.0.113.7')));
  assert.equal(tries.filter(t => !t.refusal).length, T.ADDRESS_FAILURE_LIMIT);
  assert.equal(counts.get('address:203.0.113.7'), T.ADDRESS_FAILURE_LIMIT, 'refused ones are not counted');
  await tries[0].giveBack();
  assert.equal((await T.takeAddressTry(e, from('203.0.113.7'))).refusal, null, 'a right secret leaves its place to the next');
  assert.equal((await T.takeAddressTry(e, from('198.51.100.9'))).refusal, null);
});

test('reset requests sent together stop at ten from a connection and three for an account', async () => {
  const { env: e } = env();
  assert.equal((await many(30, () => T.takeResetRequest(e, from('203.0.113.7')))).filter(over => !over).length, 10);
  assert.equal((await many(30, () => A.hasReachedResetLinkLimit(e, 'ZZ1'))).filter(over => !over).length, 3);
});

test('where the count cannot be kept, nobody is refused over it', async () => {
  const e = { TX: { unsafe: async sql => { if (/sign_in_counters/.test(sql) && !/information_schema/.test(sql)) throw new Error('ZZTEST down'); return /information_schema/.test(sql) ? [{ n: 1 }] : []; } } };
  assert.equal((await T.takeAddressTry(e, from('203.0.113.7'))).refusal, null);
  assert.equal(await T.takeResetRequest(e, from('203.0.113.7')), false);
});

const S = await import('../../functions/_lib/signIn.ts');
const D = await import('../../functions/_lib/knownDevice.ts');
const settings = { maxAttempts: 5, lockoutMinutes: 15 };
const worker = { id: 'ZZ-W1', role: 'housekeeper', failed_attempts: 0, locked_until: null };

/** The same fake with the account row: its count is added up whole, one statement at a time. */
function accountEnv(account = { ...worker }) {
  const base = env();
  const unsafe = async (sql, p) => {
    if (/failed_attempts = CASE/.test(sql)) {
      if (account.locked_until === null && account.failed_attempts >= p[2]) account.locked_until = p[3];
      account.failed_attempts++;
      return [{ failed_attempts: account.failed_attempts, locked_until: account.locked_until }];
    }
    return base.env.TX.unsafe(sql, p);
  };
  return { ...base, account, env: { SESSION_SECRET: 'ZZTEST-secret', TX: { unsafe } } };
}

test('wrong PINs sent together from one connection stop at the setting and do not lock the account', async () => {
  const { env: e, account } = accountEnv();
  const tries = await many(40, () => S.takeTry(e, from('203.0.113.7'), settings, { ...worker }));
  assert.equal(tries.filter(t => !t.refusal).length, 5);
  assert.equal(account.failed_attempts, 5);
});

test('a phone the worker signed in on is not stopped by a lock made elsewhere, and has its own few tries', async () => {
  const locked = { ...worker, failed_attempts: 20, locked_until: new Date(Date.now() + 600_000).toISOString() };
  const { env: e } = accountEnv({ ...locked });
  const cookie = (await D.deviceCookie(e, from('198.51.100.9'), worker.id)).split(';')[0];
  const phone = (value = cookie) => new Request('https://erp.example/api', { headers: { 'cf-connecting-ip': '198.51.100.9', cookie: value } });
  assert.match((await S.takeTry(e, from('198.51.100.9'), settings, { ...locked })).refusal, /Account locked/);
  assert.match((await S.takeTry(e, phone(cookie.slice(0, -2) + 'xx'), settings, { ...locked })).refusal, /Account locked/);
  const tries = await many(12, () => S.takeTry(e, phone(), settings, { ...locked }));
  assert.equal(tries.filter(t => !t.refusal).length, 5);
});
