// node --test src/lib/rememberMe.test.mjs. Only a ticked "Keep me signed in" lasts: the sign-in handlers, the reset
// link, the cookie signed again after a password change, and the Worker tab. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createHmac, pbkdf2Sync } from 'node:crypto';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const A = await import('../../functions/_lib/auth.ts');
const T = await import('../../functions/_lib/twoFactor.ts');

const SECRET = 'zztest-secret';
const HOUR = 36e5, DAY = 864e5;
const hash = (secret, salt = 'ab'.repeat(16)) => `pbkdf2$100000$${salt}$${pbkdf2Sync(secret, Buffer.from(salt, 'hex'), 100000, 32, 'sha256').toString('hex')}`;

/** A database with every table, answering each query by the first pattern that fits. */
function envWith(answers = []) {
  const unsafe = async sql => {
    const hit = answers.find(([re]) => re.test(sql));
    return hit ? hit[1] : /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
  };
  return { TX: { unsafe, begin: fn => fn({ unsafe }) }, SESSION_SECRET: SECRET };
}
const post = (path, body) => new Request(`https://erp.zztest.invalid/api/auth/${path}`, { method: 'POST', body: JSON.stringify(body) });
const sessionCookie = res => res.headers.getSetCookie().find(c => c.startsWith('tc_session='));
const claims = setCookie => JSON.parse(atob(/tc_session=([^.;]+)\./.exec(setCookie)[1]));
const assertShort = (res, why) => {
  const c = sessionCookie(res);
  assert.ok(c, `${why}: signed in (${res.status})`);
  assert.equal(claims(c).short, true, why);
  assert.ok(claims(c).exp <= claims(c).iat + 12 * HOUR, why);
  assert.doesNotMatch(c, /Max-Age/, why);
};
const assertKept = (res, why) => {
  const c = sessionCookie(res);
  assert.ok(c, `${why}: signed in (${res.status})`);
  assert.equal(claims(c).short, undefined, why);
  assert.match(c, /Max-Age=/, why);
};
/** Everything a tick could arrive as that is not the tick. */
const NOT_TICKED = [undefined, null, false, 'true', 'false', 1, 0, {}];

const person = extra => ({ id: 'ZZ1', email: 'zztest@zztest.invalid', full_name: 'ZZTEST', role: 'operations_staff', must_change_password: 0, failed_attempts: 0, locked_until: null, is_active: 1, totp_enabled_at: null, ...extra });
const TRIES = [/failed_attempts = CASE/, [{ failed_attempts: 1, locked_until: null }]];

test('the Worker PIN sign-in lasts only when ticked', async () => {
  const PinLogin = await import('../../functions/api/auth/login-pin.ts');
  const user = person({ role: 'housekeeper', password_hash: hash('482913') });
  const signIn = remember => PinLogin.onRequestPost({ request: post('login-pin', { employeeId: 'EMP-001', pin: '482913', remember }), env: envWith([[/WHERE employee_id/, [user]], TRIES]) });
  assertKept(await signIn(true), 'ticked');
  for (const v of NOT_TICKED) assertShort(await signIn(v), `remember ${JSON.stringify(v)}`);
});

test('the password sign-in counts only an exact true', async () => {
  const Login = await import('../../functions/api/auth/login.ts');
  const user = person({ password_hash: hash('ZZTEST-Pass-1') });
  const signIn = remember => Login.onRequestPost({ request: post('login', { email: user.email, password: 'ZZTEST-Pass-1', remember }), env: envWith([[/FROM users WHERE email/, [user]], TRIES]) });
  assertKept(await signIn(true), 'ticked');
  for (const v of NOT_TICKED) assertShort(await signIn(v), `remember ${JSON.stringify(v)}`);
});

test('the code step counts only an exact true, with an app code or a backup code', async () => {
  const Code = await import('../../functions/api/auth/login-2fa.ts');
  const key = { TOTP_ENC_KEY: 'zztest-totp-key-0123456789' };
  const secret = T.newSecret();
  const user = person({ totp_enabled_at: '2026-01-01', totp_secret: await T.encryptSecret(key, secret), totp_last_step: null });
  const env = { ...envWith([[/FROM users WHERE id/, [user]], [/UPDATE user_backup_codes/, [{ id: 'c1' }]], TRIES]), ...key };
  const challenge = await T.signChallenge(env, user.id);
  for (const [way, code] of [['app code', await T.totpAt(secret, T.currentStep())], ['backup code', 'abcde-fghjk']]) {
    const signIn = remember => Code.onRequestPost({ request: post('login-2fa', { challenge, code, remember }), env });
    assertKept(await signIn(true), `${way}, ticked`);
    for (const v of NOT_TICKED) assertShort(await signIn(v), `${way}, remember ${JSON.stringify(v)}`);
  }
});

test('a reset link signs in for 12 hours at most', async () => {
  const Reset = await import('../../functions/api/auth/reset-password.ts');
  const user = person();
  const env = envWith([
    [/SELECT \* FROM password_reset_tokens/, [{ token_hash: 'h', user_id: user.id, expires_at: new Date(Date.now() + HOUR).toISOString(), used_at: null }]],
    [/UPDATE password_reset_tokens SET used_at = .* RETURNING/, [{ token_hash: 'h' }]],
    [/totp_enabled_at IS NOT NULL/, [{ enabled: false }]],
    [/FROM users WHERE id = /, [user]],
  ]);
  assertShort(await Reset.onRequestPost({ request: post('reset-password', { token: 'zztest', password: 'ZZTEST-Pass-2' }), env, waitUntil: () => {} }), 'reset link');
});

const WHO = { userId: 'ZZ1', email: 'zztest@zztest.invalid', role: 'operations_staff', fullName: 'ZZTEST', sid: 's1' };
const read = setCookie => A.readSession(SECRET, /tc_session=([^;]+)/.exec(setCookie)[1]);
const again = session => A.keepOnlyThisSession(envWith(), post('x', {}), session);

test('signing the cookie again after a password change or "sign out other devices" keeps the original end', async () => {
  for (const [name, extra, ago, lasts] of [['ticked', {}, 29 * DAY, 30 * DAY], ['not ticked', { short: true }, 11 * HOUR, 12 * HOUR]]) {
    const signedIn = Date.now() - ago;
    const before = await A.readSession(SECRET, await A.signSession(SECRET, { ...WHO, ...extra }, 7 * 24, 30, signedIn));
    const set = await again(before);
    assert.equal(claims(set).exp, signedIn + lasts, name);
    // Still signed after the cut-off, so the sign-out check accepts this cookie and refuses the old ones.
    assert.ok(claims(set).iat > signedIn + ago - 1000, name);
    assert.equal(claims(set).signedInAt, signedIn, name);
    // Done twice, and slid forward by the middleware, the end does not move.
    const next = await read(set);
    assert.equal(claims(await again(next)).exp, signedIn + lasts, `${name}, twice`);
    const slid = await A.signSession(SECRET, next, 7 * 24, 30, next.iat);
    assert.equal(claims(`tc_session=${slid}`).exp, signedIn + lasts, `${name}, slid`);
  }
});

test('a cookie already in use still works, and counts from its own sign-in', async () => {
  // Built by hand in the form in use before this change, not by the code under test.
  const iat = Date.now() - 10 * DAY;
  const body = Buffer.from(JSON.stringify({ ...WHO, iat, exp: Date.now() + DAY })).toString('base64').replace(/=+$/, '');
  const s = await A.readSession(SECRET, `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`);
  assert.equal(s.userId, 'ZZ1');
  assert.equal(s.iat, iat);
  assert.equal(s.short, undefined);
  const slid = await A.signSession(SECRET, s, 40 * 24, 30, s.iat);
  assert.equal(claims(`tc_session=${slid}`).exp, iat + 30 * DAY);
});

test('the Worker tab tick: off in a browser, on in the phone app, and carried to the code step', async () => {
  const R = await import('./signInRemember.ts');
  assert.equal(R.inPhoneApp({}), false);
  assert.equal(R.inPhoneApp({ Capacitor: { isNativePlatform: () => false } }), false);
  assert.equal(R.inPhoneApp({ Capacitor: { isNativePlatform: () => true } }), true);
  assert.equal(R.inPhoneApp({ Capacitor: {} }), true);
  assert.equal(R.codeStepRemember('pin', true, false), false);
  assert.equal(R.codeStepRemember('pin', false, true), true);
  assert.equal(R.codeStepRemember('signin', true, false), true);
  assert.equal(R.codeStepRemember('reset', true, true), false);
});

test('the sign-in page draws the tick on both tabs and sends what it shows', async () => {
  // Bundled with the esbuild vite ships, so the page and the session provider run here without a browser.
  const { build } = await import('esbuild');
  const { createRequire } = await import('node:module');
  const root = new URL('../..', import.meta.url).pathname;
  const { outputFiles: [bundle] } = await build({
    stdin: { contents: "export { SessionProvider, useSession } from './src/lib/session.tsx'; export { default as LoginPage } from './src/pages/LoginPage.tsx';", resolveDir: root, loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' }, plugins: [{ name: 'no-icons', setup(b) {
      // The icon list is made by vite's build; this page is drawn without icons.
      b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'none' }));
      b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export default {}; export const icons = {};', loader: 'js' }));
    } }], define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent',
  });
  const require = createRequire(import.meta.url);
  const real = { window: globalThis.window, localStorage: globalThis.localStorage, fetch: globalThis.fetch };
  try {
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const { MemoryRouter } = require('react-router-dom');
    const module = { exports: {} };
    new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);
    const { SessionProvider, useSession, LoginPage } = module.exports;
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    const draw = (pathname, extra, child) => {
      globalThis.window = { location: { pathname, hostname: 'erp.zztest.invalid', search: '', hash: '' }, ...extra };
      return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(SessionProvider, null, React.createElement(child))));
    };
    const tick = html => /<input type="checkbox"[^>]*>(?=Keep me signed in)/.exec(html)?.[0];
    const browser = tick(draw('/portal', {}, LoginPage));
    assert.ok(browser, 'the Worker tab has the box');
    assert.doesNotMatch(browser, /checked/);
    assert.match(tick(draw('/portal', { Capacitor: { isNativePlatform: () => true } }, LoginPage)), /checked/);
    assert.match(tick(draw('/', {}, LoginPage)), /checked/, 'Office keeps its tick on');

    let session;
    draw('/portal', {}, () => { session = useSession(); return null; });
    const sent = [];
    // A two-step answer ends the call before any screen changes.
    globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ twoStep: true, challenge: 'c', backupOnly: false }), { headers: { 'content-type': 'application/json' } }); };
    await session.loginPin('EMP-001', '482913', false);
    await session.loginPin('EMP-001', '482913', true);
    assert.deepEqual(sent.map(b => b.remember), [false, true]);
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../pages/LoginPage.tsx', import.meta.url), 'utf8');
    assert.match(src, /loginPin\(`EMP-\$\{empNo\}`, password, pinRemember\)/);
    assert.match(src, /verifyCode\(twoStep!\.challenge, code, codeRemember\)/);
  } finally {
    Object.assign(globalThis, real);
  }
});
