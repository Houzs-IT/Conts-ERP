// node --test src/lib/signInSafety.test.mjs. Password storage, the PIN lock, and what ends with a password change
// (functions/_lib/auth.ts, pinLock.ts, signIn.ts). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
import { pbkdf2Sync } from 'node:crypto';
const A = await import('../../functions/_lib/auth.ts');
const L = await import('../../functions/_lib/pinLock.ts');
const S = await import('../../functions/_lib/signIn.ts');

/** The form every account had before 26 Dec 2026, made independently of the code under test. */
const oldHash = (password, salt = 'ab'.repeat(16)) => `pbkdf2$100000$${salt}$${pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100000, 32, 'sha256').toString('hex')}`;

test('an existing password still signs in, a new one is stored in the stronger form, both refuse a wrong one', async () => {
  const old = oldHash('ZZTEST-Old-1');
  assert.equal(await A.verifyPassword('ZZTEST-Old-1', old), true);
  assert.equal(await A.verifyPassword('ZZTEST-Old-2', old), false);
  const fresh = await A.hashPassword('482913');
  assert.match(fresh, /^pbkdf2\$6x100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(await A.verifyPassword('482913', fresh), true);
  assert.equal(await A.verifyPassword('482914', fresh), false);
  // The new form is six chained rounds, worked out here a second way.
  const [, , salt, hash] = fresh.split('$');
  let k = Buffer.from('482913');
  for (let i = 0; i < 6; i++) k = pbkdf2Sync(k, Buffer.from(salt, 'hex'), 100000, 32, 'sha256');
  assert.equal(k.toString('hex'), hash);
  // One form's result never passes as the other's.
  assert.equal(await A.verifyPassword('ZZTEST-Old-1', old.replace('$100000$', '$6x100000$')), false);
});

test('a refusal does the same work whatever is stored, no account included', async () => {
  const real = crypto.subtle.deriveBits.bind(crypto.subtle);
  let rounds = 0;
  crypto.subtle.deriveBits = (...a) => { rounds++; return real(...a); };
  try {
    const fresh = await A.hashPassword('ZZTEST-New-1');
    for (const stored of [null, undefined, '', 'x', 'pbkdf2$100000$00$00', oldHash('a'), fresh]) {
      rounds = 0;
      assert.equal(await A.verifyPassword('ZZTEST-wrong', stored), false, String(stored));
      assert.equal(rounds, 6, String(stored));
    }
  } finally { crypto.subtle.deriveBits = real; }
});

test('wrong PINs stop their own connection first; a stranger does not lock the worker out', () => {
  const t = o => L.pinRefusal({ ip: '203.0.113.7', wrongFrom: [], goodFrom: [], failedAttempts: 0, accountLocked: false, maxAttempts: 5, ...o });
  const five = Array(5).fill('198.51.100.9');
  assert.equal(t({ ip: '198.51.100.9', wrongFrom: five, failedAttempts: 5 }), 'connection');
  assert.equal(t({ wrongFrom: five, failedAttempts: 5 }), null, 'the worker, elsewhere, goes on');
  assert.equal(t({ ip: '198.51.100.9', wrongFrom: five, failedAttempts: 0 }), null, 'an unlock or a new PIN clears it');
  // Many connections together lock the account, but not where its owner has signed in from.
  assert.equal(t({ wrongFrom: five, failedAttempts: 20, accountLocked: true }), 'account');
  assert.equal(t({ wrongFrom: five, goodFrom: ['203.0.113.7'], failedAttempts: 20, accountLocked: true }), null);
  assert.equal(t({ wrongFrom: Array(5).fill('203.0.113.7'), goodFrom: ['203.0.113.7'], failedAttempts: 20, accountLocked: true }), 'connection', 'a known connection has the same five tries');
  // Nothing to tell connections apart by: the account's lock decides, as before.
  assert.equal(t({ ip: null, wrongFrom: five, failedAttempts: 5, accountLocked: true }), 'account');
  assert.equal(t({ wrongFrom: null, failedAttempts: 5, accountLocked: true }), 'account');
});

test('one IPv6 home or phone is one connection', () => {
  assert.equal(L.networkOf('2001:db8:1:2:aaaa::1'), L.networkOf('2001:0db8:1:2:bbbb:cccc:dddd:eeee'));
  assert.notEqual(L.networkOf('2001:db8:1:2::1'), L.networkOf('2001:db8:1:3::1'));
  assert.equal(L.networkOf('2001:db8::1'), '2001:db8:0:0');
  assert.equal(L.networkOf('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(L.networkOf(' '), null);
});

/** An env whose database has every table and answers each query by the first pattern that fits; keeps what was run. */
function envWith(answers = []) {
  const ran = [];
  const unsafe = async (sql, params) => {
    ran.push({ sql: String(sql).replace(/\s+/g, ' '), params });
    const hit = answers.find(([re]) => re.test(sql));
    return hit ? hit[1] : /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
  };
  return { ran, env: { TX: { unsafe }, SESSION_SECRET: 'zztest-secret' } };
}
const from = ip => new Request('https://erp.example/api', { headers: { 'cf-connecting-ip': ip } });
const RULES = { maxAttempts: 5, lockoutMinutes: 15 };

test('every sign-in door asks the same lock, and an office account is still locked as a whole', async () => {
  const wrong = Array(5).fill({ ip: '198.51.100.9' });
  const { env } = envWith([[/result = 'wrong_password'/, wrong], [/result = 'success'/, [{ ip: '203.0.113.7' }]]]);
  const worker = { id: 'ZZ1', role: 'housekeeper', failed_attempts: 5, locked_until: null };
  assert.match(await S.lockRefusal(env, from('198.51.100.9'), RULES, worker), /from this connection/);
  assert.equal(await S.lockRefusal(env, from('203.0.113.7'), RULES, worker), null);
  const until = new Date(Date.now() + 600_000).toISOString();
  const office = { id: 'ZZ2', role: 'operations_staff', failed_attempts: 5, locked_until: until };
  assert.match(await S.lockRefusal(env, from('203.0.113.7'), RULES, office), /Account locked/);
});

test('ending someone\'s sessions ends their AI connections and unused sign-in codes too', async () => {
  const { env, ran } = envWith();
  await A.revokeSessions(env, 'ZZ1', 'keep-this');
  const did = re => ran.filter(r => re.test(r.sql));
  assert.equal(did(/UPDATE mcp_tokens SET revoked_at/).length, 1);
  assert.equal(did(/UPDATE mcp_oauth_codes SET used = 1/).length, 1);
  assert.ok(did(/UPDATE mcp_tokens/)[0].params.includes('ZZ1'));
  assert.equal(did(/DELETE FROM user_sessions/)[0].params.includes('keep-this'), true);
});

test('after a password change the browser that made it gets a cookie signed after the cut-off', async () => {
  const { env, ran } = envWith();
  const me = { userId: 'ZZ1', email: 'zztest@example.test', role: 'operations_staff', side: 'both', departmentId: 'd1', positionId: 'p1', kind: 'staff', fullName: 'ZZTEST', sid: 's1' };
  const set = await A.keepOnlyThisSession(env, from('203.0.113.7'), me);
  const s = await A.readSession('zztest-secret', /tc_session=([^;]+)/.exec(set)[1]);
  assert.equal(s.sid, 's1');
  assert.equal(s.departmentId, 'd1');
  const stamp = ran.find(r => /sessions_revoked_at = /.test(r.sql));
  assert.ok(stamp && s.iat > Date.parse(stamp.params[0]), 'signed after the stamp');
});

/** One account's lock columns behind the one statement takeTry runs, applied in the order they arrive as a database does. */
function lockEnv(row) {
  const unsafe = async (sql, p) => {
    if (/failed_attempts = CASE/.test(sql)) {
      const [now, , limit, until] = p;
      const over = row.locked_until && row.locked_until <= now;
      if (over) { row.failed_attempts = 1; row.locked_until = null; } else {
        if (!row.locked_until && row.failed_attempts >= limit) row.locked_until = until;
        row.failed_attempts += 1;
      }
      return [{ ...row }];
    }
    if (/GREATEST\(failed_attempts - 1/.test(sql)) { row.failed_attempts = Math.max(row.failed_attempts - 1, 0); return []; }
    if (/SET locked_until = \?|SET locked_until = \$1/.test(sql)) { row.locked_until = p[0]; return []; }
    return /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
  };
  return { TX: { unsafe }, SESSION_SECRET: 'zztest-secret' };
}

test('tries sent together are counted one by one, and only the allowed number go ahead', async () => {
  const row = { failed_attempts: 0, locked_until: null };
  const env = lockEnv(row);
  const seen = { id: 'ZZ1', role: 'operations_staff', ...row };
  const tries = await Promise.all(Array.from({ length: 40 }, () => S.takeTry(env, from('203.0.113.7'), RULES, seen)));
  assert.equal(tries.filter(t => !t.refusal).length, 5);
  assert.match(tries[39].refusal, /Account locked/);
});

test('the last allowed wrong try locks; a right one waiting for its code is given back; the count starts again after a lock', async () => {
  const row = { failed_attempts: 3, locked_until: null };
  const env = lockEnv(row);
  const me = () => ({ id: 'ZZ1', role: 'operations_staff', ...row });
  let t = await S.takeTry(env, from('203.0.113.7'), RULES, me());
  await S.tryReleased(env, 'ZZ1', t);
  assert.equal(row.failed_attempts, 3);
  t = await S.takeTry(env, from('203.0.113.7'), RULES, me());
  assert.equal(await S.tryFailed(env, RULES, 'ZZ1', t), false);
  t = await S.takeTry(env, from('203.0.113.7'), RULES, me());
  assert.equal(await S.tryFailed(env, RULES, 'ZZ1', t), true);
  assert.match((await S.takeTry(env, from('203.0.113.7'), RULES, me())).refusal, /Account locked/);
  row.locked_until = new Date(Date.now() - 1000).toISOString();
  t = await S.takeTry(env, from('203.0.113.7'), RULES, me());
  assert.deepEqual([t.refusal, t.count], [null, 1]);
});

test('without "Keep me signed in" the cookie goes with the browser and ends after 12 hours at most', async () => {
  const request = new Request('https://erp.zztest.invalid/api/x');
  const who = { userId: 'u', email: 'zztest@zztest.invalid', role: 'management', fullName: 'ZZTEST' };
  const short = await A.signSession('zztest-secret', { ...who, short: true }, 7 * 24, 30);
  const read = await A.readSession('zztest-secret', short);
  assert.equal(read.short, true);
  assert.ok(JSON.parse(atob(short.split('.')[0])).exp <= read.iat + 12 * 36e5);
  assert.doesNotMatch(A.cookie(request, short, 3600), /Max-Age/);
  // Sliding the session forward keeps both rules.
  const slid = await A.signSession('zztest-secret', read, 7 * 24, 30, read.iat - 11 * 36e5);
  assert.ok(JSON.parse(atob(slid.split('.')[0])).exp <= read.iat + 36e5);
  const kept = await A.signSession('zztest-secret', who, 7 * 24, 30);
  assert.match(A.cookie(request, kept, 3600), /Max-Age=3600/);
});

test('a right password at a sign-in is stored again in the stronger form; a current one is left alone', async () => {
  const old = oldHash('ZZTEST-Old-1');
  const { env, ran } = envWith();
  await A.upgradeHash(env, 'ZZ1', 'ZZTEST-Old-1', old);
  const [write] = ran.filter(r => /SET password_hash/.test(r.sql));
  assert.match(write.params[0], /^pbkdf2\$6x100000\$/);
  assert.equal(await A.verifyPassword('ZZTEST-Old-1', write.params[0]), true);
  assert.deepEqual(write.params.slice(1), ['ZZ1', old], 'only over the value that was checked');
  ran.length = 0;
  await A.upgradeHash(env, 'ZZ1', 'ZZTEST-Old-1', write.params[0]);
  assert.equal(ran.length, 0);
});

test('the password sign-in stores an old form again, and only when the password is right', async () => {
  const stored = oldHash('ZZTEST-Old-1');
  const user = { id: 'ZZ1', email: 'zztest@example.test', full_name: 'ZZTEST', password_hash: stored, role: 'operations_staff', must_change_password: 0, failed_attempts: 0, locked_until: null, is_active: 1, totp_enabled_at: '2026-01-01' };
  const Login = await import('../../functions/api/auth/login.ts');
  const writes = async password => {
    const { env, ran } = envWith([[/FROM users WHERE email/, [user]], [/failed_attempts = CASE/, [{ failed_attempts: 1, locked_until: null }]]]);
    await Login.onRequestPost({ request: new Request('https://erp.example/api/auth/login', { method: 'POST', body: JSON.stringify({ email: user.email, password }) }), env });
    return ran.filter(r => /SET password_hash/.test(r.sql)).length;
  };
  assert.equal(await writes('ZZTEST-Old-1'), 1);
  assert.equal(await writes('ZZTEST-wrong'), 0);
});

test('a temporary password stops after its days, one with no date starts counting, a chosen password is not touched', async () => {
  const P = await import('../../functions/_lib/tempPassword.ts');
  const Login = await import('../../functions/api/auth/login.ts');
  const user = { id: 'ZZ1', email: 'zztest@example.test', full_name: 'ZZTEST', password_hash: oldHash('ZZTEST-Temp-1'), role: 'operations_staff', must_change_password: 1, failed_attempts: 0, locked_until: null, is_active: 1, totp_enabled_at: '2026-01-01' };
  const run = async (until, extra = {}) => {
    const { env, ran } = envWith([[/SELECT temp_password_expires_at/, [{ temp_password_expires_at: until }]], [/FROM users WHERE email/, [{ ...user, ...extra }]], [/failed_attempts = CASE/, [{ failed_attempts: 1, locked_until: null }]]]);
    const res = await Login.onRequestPost({ request: new Request('https://erp.example/api/auth/login', { method: 'POST', body: JSON.stringify({ email: user.email, password: 'ZZTEST-Temp-1' }) }), env });
    return { body: await res.json(), ran };
  };
  const past = new Date(Date.now() - 1000).toISOString(), soon = new Date(Date.now() + 86400_000).toISOString();
  assert.equal((await run(past)).body.error.message, P.TEMP_PASSWORD_OVER);
  assert.equal((await run(soon)).body.error, undefined);
  assert.equal((await run(past, { must_change_password: 0 })).body.error, undefined);
  const undated = await run(null);
  assert.equal(undated.body.error, undefined);
  const [write] = undated.ran.filter(r => /SET temp_password_expires_at/.test(r.sql));
  assert.ok(Math.abs(new Date(write.params[0]) - Date.now() - P.TEMP_PASSWORD_DAYS * 86400_000) < 60_000);
});

test('a new field login starts its first PIN days when it is made, not at first sign-in', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../../functions/_lib/fieldAccess.ts', import.meta.url), 'utf8');
  assert.match(src.slice(src.indexOf("INSERT INTO users"), src.indexOf("The login takes its roster")), /await startTempPassword\(env, userId\);/);
});
