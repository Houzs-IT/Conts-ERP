// node --experimental-strip-types --test src/lib/feRum.test.mjs. Front-end telemetry: what may leave the browser
// (feRumMask.ts), and when a screen counts as slow or stuck (fe-rum.ts) against a stand-in browser.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { maskPath, scrubText } = await import('./feRumMask.ts');

test('link codes, tokens and record ids never appear in an address', () => {
  assert.equal(maskPath('/book/abcdef'), '/book/~');
  assert.equal(maskPath('/book/Xy12-secret/extra?b=tok'), '/book/~');
  assert.equal(maskPath('/api/public/meetings/plainletters/slots'), '/api/public/meetings/~');
  assert.equal(maskPath('/owners/own_8f3a21/portal'), '/owners/~/portal');
  assert.equal(maskPath('/x/AbCdEfGhIjKlMnOp'), '/x/~');
  assert.equal(maskPath('/x/a@b.com'), '/x/~');
  assert.equal(maskPath('/reset-password?token=abc'), '/reset-password');
});

test('screen names stay as they are', () => {
  for (const p of ['/', '/login', '/transport/3pl', '/api/auth/login-2fa', '/finance/airbnb-reconciliation', '/system/integrations/hostplatform', '/book/~']) {
    assert.equal(maskPath(p), p);
  }
});

test('error text loses codes, query strings, emails and tokens', () => {
  const out = scrubText('failed https://x.com/book/SECRET1 /a?token=abc for a.b@x.com 123e4567-e89b-12d3-a456-426614174000');
  for (const secret of ['SECRET1', 'token=abc', 'a.b@x.com', '123e4567']) assert.ok(!out.includes(secret), out);
});

test('slow, failed and stuck calls are sent; quick ones and idle screens are not', async () => {
  let now = 0;
  const sent = [];
  const listeners = {};
  const location = { pathname: '/owners' };
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  mock.method(performance, 'now', () => now);
  globalThis.window = { location, addEventListener: (n, f) => { listeners[n] = f; } };
  globalThis.document = { visibilityState: 'visible' };
  globalThis.history = { pushState: (_s, _t, url) => { location.pathname = url; }, replaceState: () => {} };
  globalThis.requestAnimationFrame = f => f();
  mock.method(globalThis, 'fetch', async (_url, init) => { sent.push(...JSON.parse(init.body).events); return { ok: true }; });
  const rum = await import('./fe-rum.ts');
  const pass = ms => { now += ms; mock.timers.tick(ms); };
  const drain = async () => { listeners.pagehide(); await new Promise(r => setImmediate(r)); return sent.splice(0); };
  rum.initFeRum();

  // A screen that asked for nothing is not stuck.
  pass(rum.STUCK_AFTER_MS);
  assert.deepEqual((await drain()).filter(e => e.kind === 'stuck'), []);

  // A quick good answer is not sent.
  rum.apiStarted('GET', '/owners')(200);
  assert.deepEqual((await drain()).filter(e => e.kind === 'api'), []);

  // Still waiting after 15 s: stuck, then slow when it lands.
  history.pushState(null, '', '/book/SECRET');
  await Promise.resolve();
  const done = rum.apiStarted('GET', '/public/meetings/SECRET?b=1');
  pass(rum.STUCK_AFTER_MS);
  done(200);
  let events = await drain();
  assert.equal(events.find(e => e.kind === 'stuck').route, '/book/~');
  assert.equal(events.find(e => e.kind === 'api').endpoint, '/api/public/meetings/~');
  assert.ok(!JSON.stringify(events).includes('SECRET'));

  // The sign-in screen is "/login" on any address; an expected "not signed in" answer does not make it stuck.
  history.pushState(null, '', '/finance/revenue');
  rum.setScreenLabel('/login');
  await Promise.resolve();
  rum.apiStarted('GET', '/auth/session')(401);
  rum.apiStarted('POST', '/auth/logout')(401);
  pass(rum.STUCK_AFTER_MS);
  events = await drain();
  assert.deepEqual(events.filter(e => e.kind === 'stuck'), []);
  assert.deepEqual(events.filter(e => e.kind === 'api').map(e => [e.route, e.endpoint]), [['/login', '/api/auth/logout']]);

  // A sign-in that hangs is stuck on "/login", even after other calls answered.
  rum.apiStarted('GET', '/settings/public')(200);
  const signIn = rum.apiStarted('POST', '/auth/login');
  pass(rum.STUCK_AFTER_MS);
  signIn(200);
  events = await drain();
  assert.equal(events.find(e => e.kind === 'stuck').route, '/login');
  assert.equal(events.find(e => e.metric === 'sign_in').value, rum.STUCK_AFTER_MS);

  // A cancelled call says nothing.
  rum.apiStarted('GET', '/owners')(null);
  assert.deepEqual((await drain()).filter(e => e.kind === 'api'), []);
  rum.stopFeRum();
  mock.timers.reset();
});
