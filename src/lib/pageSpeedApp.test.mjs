// node --test src/lib/pageSpeedApp.test.mjs (NODE_OPTIONS=--experimental-strip-types). The page timings around the
// meter (page-speed.test.mjs): which pages are named, the hand-over while the meter loads, and the server route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { pageOf } = await import('./pageOf.ts');
const { onRequestPost } = await import('../../functions/api/page-speed.ts');
const { signSession } = await import('../../functions/_lib/auth.ts');

test('pages are named by their route, never by an id', () => {
  assert.equal(pageOf('/'), '/');
  assert.equal(pageOf('/properties/units/new'), '/properties/units/new');
  assert.equal(pageOf('/properties/units/ZZ-1'), '/properties/units/:id');
  assert.equal(pageOf('/owners/statements'), '/owners/statements');
  assert.equal(pageOf('/owners/abc-123/portal/'), '/owners/:id/portal');
  assert.equal(pageOf('/finance/statements/abc/report'), '/finance/statements/:id/report');
  assert.equal(pageOf('/system/settings/anything'), '/system/settings/:section');
});

test('sign-in, guest and unknown addresses are not timed', () => {
  for (const path of ['/login', '/reset-password', '/change-password', '/book/abc123', '/ai-connect', '/dream-crafter-ai-connect', '/no-such-page', '/owners/a/b/c']) {
    assert.equal(pageOf(path), null, path);
  }
});

test('requests still out when the meter arrives are handed to it, and the sign-in screen is dropped', async () => {
  const { requestStarted, notMeasured, loadPageSpeed, isMeterFailure } = await import('./pageSpeedStart.ts');
  const early = requestStarted();
  const answeredBefore = requestStarted();
  answeredBefore();
  notMeasured();
  const seen = [];
  // The meter's own download failing must not reload the page; Safari's message names no file.
  const safari = 'Importing a module script failed.', page = 'Failed to fetch dynamically imported module: https://erp.example/assets/UnitsPage-x.js';
  assert.equal(isMeterFailure(safari), false);
  const failing = loadPageSpeed(async () => { throw new TypeError(safari); });
  assert.deepEqual([isMeterFailure(safari), isMeterFailure(page), isMeterFailure(page.replace('UnitsPage', 'pageSpeedBrowser'))], [true, false, true]);
  await failing;
  assert.equal(isMeterFailure(safari), false);
  await loadPageSpeed(async () => ({ start: () => ({
    requestStarted: () => { seen.push('start'); return () => seen.push('end'); },
    renamePage: page => seen.push(page),
    flush: () => seen.push('flush'),
  }) }));
  early();
  requestStarted()();
  assert.deepEqual(seen, [null, 'start', 'end', 'start', 'end']);
  // Signed out: the sums leave now, not under the next person's name.
  notMeasured();
  assert.deepEqual(seen.slice(5), [null, 'flush']);
});

const SECRET = 'test-only-secret';
const row = { page: '/owners/:id', device: 'phone', n: 2, total_ms: 900, worst_ms: 600, slow_n: 0, stuck_n: 0 };

/** One call to the route: its status, and what it sent on to the hub. */
async function post(role, body, env = {}) {
  const token = role && await signSession(SECRET, { userId: 'u-1', email: 'zz@local.test', role, kind: 'management', fullName: 'ZZ Test' }, 1, 1);
  const request = new Request('https://erp.example/api/page-speed', { method: 'POST', headers: token ? { cookie: `tc_session=${token}` } : {}, body: JSON.stringify(body) });
  const sent = [], background = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return new Response('{}', { status: 201 }); };
  try {
    const response = await onRequestPost({ request, env: { SESSION_SECRET: SECRET, IT_HUB_URL: 'https://hub.example/', IT_HUB_API_KEY: 'k', ...env }, waitUntil: p => background.push(p) });
    await Promise.all(background);
    return { status: response.status, sent };
  } finally { globalThis.fetch = real; }
}

test('a staff member\'s rows go to the hub under their own name, with nothing extra', async () => {
  const { status, sent } = await post('management', { person: { key: 'x', name: 'Someone else' }, rows: [{ ...row, secret: 'no' }] });
  assert.equal(status, 204);
  assert.equal(sent[0].url, 'https://hub.example/api/v1/sys/page-speed');
  assert.deepEqual(sent[0].headers, { Authorization: 'Bearer k', 'Content-Type': 'application/json' });
  assert.deepEqual(sent[0].body, { person: { key: 'u-1', name: 'ZZ Test' }, rows: [row] });
});

test('the requests behind the pages go on too, also without a page; requests that are not that are left out', async () => {
  const slow = { page: '/owners/:id', device: 'phone', path: '/api/owners/:id', slow_n: 1, failed_n: 0, worst_ms: 4000 };
  const requests = { n: 40, over_1500: 2, over_2000: 1, failed_n: 0, slow: [slow] };
  const alone = await post('management', { rows: [], requests: { ...requests, extra: 'no', slow: [{ ...slow, query: 'no' }] } });
  assert.deepEqual(alone.sent[0].body, { person: { key: 'u-1', name: 'ZZ Test' }, rows: [], requests });
  for (const bad of [{ ...requests, n: -1 }, { ...requests, slow: [{ ...slow, path: 'x' }] }, { ...requests, slow: 'x' }, 'x']) {
    assert.deepEqual((await post('management', { rows: [row], requests: bad })).sent[0].body, { person: { key: 'u-1', name: 'ZZ Test' }, rows: [row] });
  }
  assert.equal((await post('management', { rows: [] })).sent.length, 0);
});

test('signed out is refused, an owner and a hub that is not set up send nothing', async () => {
  assert.equal((await post(null, { rows: [row] })).status, 401);
  for (const call of [post('owner', { rows: [row] }), post('management', { rows: [row] }, { IT_HUB_API_KEY: '' })]) {
    const { status, sent } = await call;
    assert.equal(status, 204);
    assert.equal(sent.length, 0);
  }
});

test('rows that are not page timings are refused', async () => {
  for (const rows of [undefined, [null], [{ ...row, page: 'owners' }], [{ ...row, page: '/'.repeat(121) }], [{ ...row, device: 'tablet' }],
    [{ ...row, n: -1 }], [{ ...row, total_ms: 1.5 }], Array(101).fill(row)]) {
    const { status, sent } = await post('management', { rows });
    assert.equal(status, 400);
    assert.equal(sent.length, 0);
  }
  assert.equal((await post('management', { rows: [row], filler: 'x'.repeat(65 * 1024) })).status, 400);
});
