// node --test src/lib/errorReporter.test.mjs (NODE_OPTIONS=--experimental-strip-types). What a screen's fault report
// keeps (no query strings, no email addresses), how it is batched, and what the server stores of it. ZZTEST data only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

const listeners = {};
let sent = [];
let online = true;
globalThis.window = { location: { pathname: '/owners/12' }, addEventListener: (type, fn) => { listeners[type] = fn; } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; } } });
globalThis.fetch = async (url, init) => { sent.push({ url, ...init, events: JSON.parse(init.body).events }); throw new Error('server down'); };

const { cleanMessage, cleanAddress } = await import('./errorText.ts');
const { report, flush, installErrorReporting, BATCH_MAX, PAGE_LOAD_MAX } = await import('./errorReporter.ts');

beforeEach(() => { flush(); sent = []; online = true; if (globalThis.window) window.location.pathname = '/owners/12'; });

test('query strings and email addresses are taken out, ordinary text is not', () => {
  assert.equal(cleanMessage('GET /api/guests?q=Tan+Ah&token=abc123 failed for zz.guest@zztest.invalid'), 'GET /api/guests failed for [email]');
  assert.equal(cleanMessage('https://erp.zztest.invalid/reset?token=zzsecret'), 'https://erp.zztest.invalid/reset');
  assert.equal(cleanMessage("Cannot read properties of undefined (reading 'a'): x?.y"), "Cannot read properties of undefined (reading 'a'): x?.y");
  assert.equal(cleanMessage('x'.repeat(5000)).length, 300);
  assert.equal(cleanAddress('/owners/12/statements?month=2026-12#t'), '/owners/:id/statements');
  assert.equal(cleanAddress('/m/Zz9LinkCode123456'), '/m/:id');
  assert.equal(cleanAddress('/purchase-invoices'), '/purchase-invoices');
});

test('the same fault is one event with a count, sent once', () => {
  for (let i = 0; i < 3; i++) report({ kind: 'crash', error: new TypeError('ZZTEST boom') });
  report({ kind: '5xx', api: '/units/u-0123456789abcdef?x=1', status: 500 });
  flush();
  flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/client-errors');
  assert.equal(sent[0].keepalive, true);
  assert.deepEqual(sent[0].events.map(e => [e.kind, e.page, e.api, e.status, e.message, e.count]), [
    ['crash', '/owners/:id', undefined, undefined, 'TypeError: ZZTEST boom', 3],
    ['5xx', '/owners/:id', '/units/:id', 500, '500 /units/:id', 1],
  ]);
});

test('offline: the batch is dropped, not kept', () => {
  online = false;
  report({ kind: 'crash', error: 'ZZTEST offline' });
  flush();
  online = true;
  flush();
  assert.equal(sent.length, 0);
});

test('window errors and request problems are picked up; a shown refusal is not', () => {
  installErrorReporting();
  listeners.error({ error: new Error('ZZTEST window') });
  listeners.unhandledrejection({ reason: Object.assign(new Error('ZZTEST refused'), { name: 'ApiFailure' }) });
  listeners.error({ message: 'ResizeObserver loop limit exceeded' });
  listeners['conts:request-problem']({ detail: { kind: 'slow', api: '/reservations', status: 200 } });
  flush();
  assert.deepEqual(sent[0].events.map(e => e.kind), ['unhandled', 'slow']);
});

test('a burst of second tries leaves room for a crash', () => {
  for (let i = 0; i < BATCH_MAX; i++) report({ kind: 'retried', api: `/zz-${i}`, status: 503 });
  report({ kind: 'crash', error: 'ZZTEST after the burst' });
  flush();
  assert.deepEqual([sent[0].events.length, sent[0].events.at(-1).kind], [BATCH_MAX / 2 + 1, 'crash']);
});

test('one batch and one page load are both capped', () => {
  for (let i = 0; i < BATCH_MAX + 5; i++) report({ kind: 'unhandled', error: `ZZTEST batch ${i} x` });
  flush();
  assert.equal(sent[0].events.length, BATCH_MAX);
  sent = [];
  for (let i = 0; i < PAGE_LOAD_MAX * 2; i++) { report({ kind: 'crash', error: 'ZZTEST loop' }); }
  flush();
  assert.ok(sent[0].events[0].count < PAGE_LOAD_MAX);
});

test('the server stores only what it can trust, and the health card counts it', async () => {
  const { onRequestPost } = await import('../../functions/api/client-errors.ts');
  const { screenCrashes } = await import('../../functions/_lib/systemHealth.ts');
  const { signSession } = await import('../../functions/_lib/auth.ts');
  // PGlite takes a window for a browser.
  delete globalThis.window;
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`
    create schema pos; set search_path = pos;
    create table client_errors (id text primary key, happened_at text, kind text, page text, api text, status int, message text, user_label text, count int);
    create table settings (key text primary key, value text);
    create table access_rules (scope text, scope_id text, area text, level text);
  `);
  const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
  const post = async (name, events) => {
    const token = await signSession(env.SESSION_SECRET, { userId: name, email: 'zz@zztest.invalid', role: 'management', fullName: name }, 1, 1);
    const res = await onRequestPost({ request: new Request('https://erp.zztest.invalid/api/client-errors', { method: 'POST', headers: { cookie: `tc_session=${token}` }, body: JSON.stringify({ events }) }), env, params: {} });
    return res.json();
  };
  const crash = { kind: 'crash', page: '/units/7?q=zz', message: 'boom zz.a@zztest.invalid', happenedAt: '1999-01-01T00:00:00Z', count: 2, user_label: 'forged' };

  assert.equal((await screenCrashes(env, 'message')).status, 'ok');
  assert.deepEqual(await post('ZZTEST One', [crash, { kind: 'other', message: 'no' }, null]), { stored: 1 });
  const [row] = (await db.query('select page, message, user_label, happened_at, count from client_errors')).rows;
  assert.deepEqual([row.page, row.message, row.user_label, row.count], ['/units/:id', 'boom [email]', 'ZZTEST One', 2]);
  assert.ok(row.happened_at > '2000', 'a clock far off is replaced by the server time');
  let card = await screenCrashes(env, 'message');
  assert.deepEqual([card.value, card.status, card.summary], ['2', 'warning', '2 crashes on 1 screen for 1 person']);
  assert.match(card.detail, /^Crashed: \/units\/:id \(2; last \d\d\/\d\d \d\d:\d\d; boom \[email\]\)\.$/);
  await post('ZZTEST One', [{ kind: '5xx', page: '/units', api: '/units/123456789012', status: 500, message: '500 /units/:id', count: 3 }]);
  assert.match((await screenCrashes(env, 'message')).detail, /Server errors: \/units\/:id \(3; last \d\d\/\d\d \d\d:\d\d; status 500\)\. 3 other faults on screens/);
  for (const n of ['Two', 'Three', 'Four', 'Five']) await post(`ZZTEST ${n}`, [{ ...crash, count: 1 }]);
  card = await screenCrashes(env, 'message');
  assert.deepEqual([card.value, card.status], ['6', 'critical']);
});

test('the card gives the newest report of each screen, top 3 of each kind, and only the type to the outside report', async () => {
  const { screenCrashes } = await import('../../functions/_lib/systemHealth.ts');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create schema pos; set search_path = pos;
    create table client_errors (id text primary key, happened_at text, kind text, page text, api text, status int, message text, user_label text, count int);`);
  const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
  const recent = m => new Date(Date.now() - m * 60_000).toISOString();
  let id = 0;
  const add = (kind, page, api, status, message, at, count = 1) => db.query(
    'insert into client_errors values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [`z${++id}`, at, kind, page, api, status, message, 'ZZTEST', count]);
  // The older error sorts after the newer one, so taking the largest of each column would join the wrong ones.
  await add('crash', '/my-claims', null, null, 'TypeError: zz older', recent(90), 2);
  await add('crash', '/my-claims', null, null, 'RangeError: zz newer', recent(30));
  await add('5xx', '/x', '/nav', 503, '503 /nav', recent(80));
  await add('5xx', '/x', '/nav', 500, '500 /nav', recent(20));
  for (const [i, api] of ['/a', '/b', '/c', '/d'].entries()) await add('slow', '/x', api, 200, `200 ${api}`, recent(10), 9 - i);
  await add('unhandled', '/units', null, null, 'zz plain words', recent(10));
  await add('timeout', '/x', '/t', 504, '504 /t', recent(10));
  await add('retried', '/x', '/r', 502, '502 /r', recent(10), 4);
  await add('crash', '/old', null, null, 'Error: zz last week', '2000-01-01T00:00:00.000Z');

  const { detail } = await screenCrashes(env, 'message');
  const when = m => { const t = new Date(Date.now() - m * 60_000 + 8 * 3600e3).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}`; };
  assert.match(detail, new RegExp(`Crashed: /my-claims \\(3; last ${when(30)} \\d\\d:\\d\\d; RangeError: zz newer\\)\\.`));
  assert.match(detail, /Server errors: \/nav \(2; last [^;]+; status 500\)\./);
  assert.match(detail, /Screen errors: \/units \(1; last [^;]+; zz plain words\)\./);
  assert.match(detail, /No answer in time: \/t \(1; last [^;]+; status 504\)\./);
  assert.match(detail, /Slow: \/a \(9;[^)]+\), \/b \(8;[^)]+\), \/c \(7;[^)]+\)\. /);
  assert.doesNotMatch(detail, /\/d |zz older|zz last week/);
  assert.match(detail, /Worked on the second try: \/r \(4; last [^;]+; status 502\)\./);
  // 2 server errors, 30 slow, 1 screen error and 1 timeout; the 4 second tries are not errors anyone saw.
  assert.match(detail, /34 other faults/);

  const out = (await screenCrashes(env, 'type')).detail;
  assert.match(out, /Crashed: \/my-claims \(3; last [^;]+; RangeError\)\./);
  assert.match(out, /Screen errors: \/units \(1; last [^;)]+\)\./);
  assert.doesNotMatch(out, /zz /);
});
