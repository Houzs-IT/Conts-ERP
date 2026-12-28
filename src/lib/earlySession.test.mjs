// node --test src/lib/earlySession.test.mjs (NODE_OPTIONS=--experimental-strip-types). index.html asks who is signed in
// before the app's code has arrived; the app uses that answer once.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context); }
    catch (e) { if (specifier.startsWith('.') && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + '.ts', context); throw e; }
  }`));

globalThis.window = new EventTarget();
const { api, ApiFailure } = await import('./api.ts');

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let asked = [];
let next = () => answer({ user: 'asked again' });
globalThis.fetch = async (url) => { asked.push(url); return next(); };

beforeEach(() => { asked = []; next = () => answer({ user: 'asked again' }); delete window.__contsSession; });

test('the first session read takes the early answer, a later one asks', async () => {
  window.__contsSession = Promise.resolve(answer({ user: 'early' }));
  assert.deepEqual(await api.get('/auth/session'), { user: 'early' });
  assert.deepEqual(asked, []);
  assert.deepEqual(await api.get('/auth/session'), { user: 'asked again' });
  assert.deepEqual(asked, ['/api/auth/session']);
});

test('another read leaves the early answer where it is', async () => {
  window.__contsSession = Promise.resolve(answer({ user: 'early' }));
  await api.get('/settings/public');
  assert.deepEqual(asked, ['/api/settings/public']);
  assert.deepEqual(await api.get('/auth/session'), { user: 'early' });
});

test('an early answer from before a write (a sign-in) is not used', async () => {
  window.__contsSession = Promise.resolve(answer({ error: { code: 'UNAUTHENTICATED' } }, 401));
  next = () => answer({ user: 'just signed in' });
  await api.post('/auth/login', {});
  assert.deepEqual(await api.get('/auth/session'), { user: 'just signed in' });
});

test('an early read that failed is asked again; signed out stays signed out', async () => {
  window.__contsSession = Promise.reject(new TypeError('Failed to fetch'));
  assert.deepEqual(await api.get('/auth/session'), { user: 'asked again' });
  window.__contsSession = Promise.resolve(answer({}, 503));
  assert.deepEqual(await api.get('/auth/session'), { user: 'asked again' });
  window.__contsSession = Promise.resolve(answer({ error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } }, 401));
  asked = [];
  await assert.rejects(api.get('/auth/session'), e => e instanceof ApiFailure && e.status === 401);
  assert.deepEqual(asked, []);
});

test('index.html asks for the address the app reads, under the name it looks for', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /window\.__contsSession = fetch\('\/api\/auth\/session'/);
});
