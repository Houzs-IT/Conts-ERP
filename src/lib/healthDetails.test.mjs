// node --test src/lib/healthDetails.test.mjs (NODE_OPTIONS=--experimental-strip-types). The lists sent to IT Support behind
// the health report, on real SQL (PGlite). Invented data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { backupsSection, buildHealthDetails, databaseSection, errorWords, plainReason, sendHealthDetails, shortAddress, signInsSection } = await import('../../functions/_lib/healthDetails.ts');
const { onRequestPost } = await import('../../functions/api/system/health/hub-report.ts');
const { PGlite } = await import('@electric-sql/pglite');

const db = new PGlite();
await db.exec(`
  create table audit_log (occurred_at text, action text, entity_table text, entity_id text, after_state text);
  create table notification_log (id text, template text, channel text, recipient text, state text, error text, queued_at text, sent_at text);
  create table client_errors (id text, happened_at text, kind text, page text, api text, status int, message text, user_label text, count int);
  create table login_events (user_id text, email text, at text, ip text, result text);
  create table users (id text, role text);`);
const now = Date.now();
const at = hours => new Date(now - hours * 3600e3).toISOString();
const put = (table, row) => db.query(`insert into ${table} (${Object.keys(row)}) values (${Object.keys(row).map((_, i) => `$${i + 1}`)})`, Object.values(row));
await put('audit_log', { occurred_at: at(2), action: 'cron.failed', entity_table: 'cron', entity_id: 'dailyDigest', after_state: '{"error":"status 503 for someone@example.com"}' });
await put('audit_log', { occurred_at: at(100), action: 'cron.failed', entity_table: 'cron', entity_id: 'meetingMail', after_state: '{"error":"late"}' });
await put('audit_log', { occurred_at: at(4), action: 'channex.push_failed', entity_table: 'units', entity_id: 'u1', after_state: '{"error":"refused for \\"Example Guest\\""}' });
await put('notification_log', { id: '1', template: 'account.invited', channel: 'email', recipient: 'guest@example.com', state: 'failed', error: 'Refused for guest@example.com, +60 12-345 6789', queued_at: at(3) });
await put('notification_log', { id: '2', template: 'owner.statement_ready', channel: 'email', recipient: 'b@example.com', state: 'failed', error: 'old', queued_at: at(24 * 20) });
await put('notification_log', { id: '3', template: 'account.invited', channel: 'email', recipient: 'c@example.com', state: 'sent', queued_at: at(5), sent_at: at(5) });
await put('client_errors', { id: '1', happened_at: at(1), kind: 'crash', page: '/units/:id', message: "TypeError: Cannot read properties of undefined (reading 'name')", user_label: 'Example Person', count: 2 });
await put('client_errors', { id: '2', happened_at: at(1), kind: 'unhandled', page: '/guests', message: 'Error: Example Guest has no phone number', user_label: 'Example Person', count: 1 });
await put('client_errors', { id: '3', happened_at: at(1), kind: '5xx', page: '/units', api: '/api/units/:id', status: 502, message: '502 /api/units/:id', user_label: 'Example Person', count: 1 });
await put('users', { id: 'example-person', role: 'housekeeper' });
for (let i = 0; i < 12; i++) await put('login_events', { user_id: 'example-person', email: 'person@example.com', at: at(1), ip: '203.0.113.77', result: 'wrong_password' });

const asked = [];
const env = { TX: { unsafe: async (sql, args) => { asked.push(sql); return (await db.query(sql, args)).rows; } } };
const check = (key, status, summary, more = {}) => ({ key, label: key, value: '1', status, summary, ...more });
const report = (latency = 40) => ({
  ok: true, time: at(0), db: { ok: true, latency_ms: latency }, r2: { bound: true, ok: true, latency_ms: 20 }, counts: {}, problems: [],
  checks: [check('email', 'warning', '1 failed'), check('whatsapp', 'off', 'Not set up', { notSetUp: true }), check('channels', 'off', "Channex's status page could not be read"), check('jobs', 'ok', 'Nothing waiting on them'), check('screens', 'warning', '2 crashes'), check('db_size', 'ok', 'Size', { value: '1.2 GB' })],
});
const engineSays = {
  data: { ok: true, ms: 30 }, files: { ok: true, ms: 9 }, ai_key: true, signed_sessions: true,
  errors: { total: 3, rows: [
    { message: 'TypeError: x.map is not a function', route: '/sales-orders/SO-1001', count: 4, people: 2, last_at: at(1) },
    { message: 'Could not open the order of Example Customer', route: '/sales-orders', count: 1, people: 1, last_at: at(1) },
    { message: '[slow 2s+] GET /api/scm/orders/:id', route: '/sales-orders', count: 9, people: 3, last_at: at(1) }] },
  stock: { at: at(8), total: 1, items: [{ kind: 'GRN', number: 'GRN-EXAMPLE' }] },
};
const withEngine = { ...env, SCM_ENGINE_API: 'https://engine.test', SCM_ENGINE_SITE: 'https://site.test', SCM_ENGINE_SSO_SECRET: 's'.repeat(40) };
const answering = answers => { const calls = []; globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); const r = answers(String(url), init); if (r instanceof Error) throw r; return r; }; return calls; };
const rowOf = (section, key, value) => section.rows.find(r => r[key] === value);

test('every section is there, in the columns of the contract, and nothing personal is in it', async () => {
  const calls = answering(() => Response.json(engineSays));
  const { sections } = await buildHealthDetails(withEngine, report(), now);
  assert.deepEqual(Object.keys(sections), ['jobs', 'transfers', 'transfer_items', 'errors', 'backups', 'database', 'services', 'sign_ins']);
  const columns = { jobs: 'last_at,last_good_at,name,note,status', transfer_items: 'at,reason,status,transfer,what', errors: 'count,kind,last_at,message,people,place', backups: 'last_at,name,note,status', database: 'name,note,read_at,status,value', services: 'last_at,name,note,status,value', sign_ins: 'count,kind,last_at,who',
    transfers: 'can_close,failed,handled_by,key,label,last_good_at,note,older,oldest_waiting_min,open,refused,status,waiting' };
  for (const [name, section] of Object.entries(sections)) for (const row of section.rows) assert.equal(Object.keys(row).sort().join(), columns[name], name);
  assert.doesNotMatch(JSON.stringify(sections), /@|example-person|Example (?:Person|Guest|Customer)|345 6789|203\.0\.113\.77|SO-1001/);
  assert.match(calls[0].init.headers['x-conts-health'], /^[\w-]+\.[\w-]+$/);
});

test('messages, stock and jobs say what is wrong and who handles it', async () => {
  answering(() => Response.json(engineSays));
  const { sections } = await buildHealthDetails(withEngine, report(), now);
  const email = rowOf(sections.transfers, 'key', 'email');
  assert.deepEqual([email.status, email.open, email.older, email.handled_by, email.can_close], ['warning', 1, 1, 'Finance', false]);
  assert.equal(rowOf(sections.transfers, 'key', 'whatsapp').status, 'off');
  const stock = rowOf(sections.transfers, 'key', 'stock_check');
  assert.deepEqual([stock.status, stock.open, stock.handled_by], ['warning', 1, 'Warehouse']);
  assert.deepEqual(sections.transfer_items.rows.map(r => [r.transfer, r.what]), [['email', 'Account invited'], ['stock_check', 'GRN GRN-EXAMPLE']]);
  assert.equal(rowOf(sections.jobs, 'name', 'Daily summary notice').status, 'warning');
  assert.equal(rowOf(sections.jobs, 'name', 'Meeting emails').status, 'not_measured');
  assert.equal(rowOf(sections.jobs, 'name', 'All other jobs').status, 'not_measured');
  assert.equal(rowOf(sections.services, 'name', 'Airbnb, Booking.com and Agoda, as Channex reports them').status, 'not_measured');
});

test('errors: code words are kept, free words are not, and the engine screens are in the list', async () => {
  answering(() => Response.json(engineSays));
  const { errors } = (await buildHealthDetails(withEngine, report(), now)).sections;
  assert.equal(errors.total, 7);
  assert.equal(rowOf(errors, 'place', 'An update to the channels was refused').message, 'refused for [...]');
  assert.equal(errors.rows[0].message, 'TypeError: Cannot read properties of undefined (reading [...])');
  assert.equal(rowOf(errors, 'place', '/guests').message, 'Error');
  assert.equal(rowOf(errors, 'place', '/api/units/:id').message, 'Status 502');
  assert.equal(rowOf(errors, 'place', 'Supply chain /sales-orders/:id').message, 'TypeError: x.map is not a function');
  assert.equal(errors.rows.at(-1).kind, 'Slow answer');
  assert.equal(errorWords('ZZTEST name'), 'The words are kept in the system: they can hold a name');
});

test('what was not read is never ok: a slow database, a silent engine, a night without a stock check', async () => {
  answering(() => new Error('no answer'));
  asked.length = 0;
  let { sections } = await buildHealthDetails(withEngine, report(4000), now);
  assert.equal(asked.length, 0);
  for (const name of ['transfer_items', 'errors', 'sign_ins']) assert.equal(sections[name].status, 'not_measured', name);
  assert.equal(rowOf(sections.transfers, 'key', 'email').status, 'not_measured');
  assert.equal(rowOf(sections.transfers, 'key', 'stock_check').status, 'not_measured');
  assert.equal(rowOf(sections.services, 'name', 'Supply chain server').status, 'critical');
  assert.equal(rowOf(sections.database, 'name', 'Answer time').status, 'warning');
  answering(() => Response.json({ ...engineSays, stock: null, errors: null }));
  ({ sections } = await buildHealthDetails(withEngine, report(), now));
  assert.equal(rowOf(sections.transfers, 'key', 'stock_check').status, 'not_measured');
  assert.match(sections.errors.summary, /supply chain screens were not read/);
  answering(() => Response.json({ ...engineSays, stock: { at: at(72), total: 0, items: [] } }));
  ({ sections } = await buildHealthDetails(withEngine, report(), now));
  assert.equal(rowOf(sections.transfers, 'key', 'stock_check').status, 'not_measured');
});

test('a supply chain server closed for maintenance is said, and is not a fault', async () => {
  answering(() => new Response('{}', { status: 503, headers: { 'X-System-Upgrade': 'closed' } }));
  const { sections } = await buildHealthDetails(withEngine, report(), now);
  const server = rowOf(sections.services, 'name', 'Supply chain server');
  assert.deepEqual([server.status, server.value], ['not_measured', 'Under maintenance']);
  assert.equal(rowOf(sections.transfers, 'key', 'stock_check').status, 'not_measured');
});

test("connections, long questions and Supabase's own copy are read; the nightly copy still says it is not read here", async () => {
  answering(() => Response.json(engineSays));
  const { database, backups } = (await buildHealthDetails(env, report(), now)).sections;
  assert.match(rowOf(database, 'name', 'Connections in use').value, /^\d+ of \d+$/);
  assert.equal(rowOf(database, 'name', 'Questions open over 30 seconds').status, 'ok');
  assert.equal(rowOf(database, 'name', 'Memory').status, 'not_measured');
  assert.equal(rowOf(backups, 'name', "Supabase's own running copy").status, 'not_measured', 'this test database keeps none');
  const server = more => ({ used: 10, most: 60, long: 0, hidden: 0, kept_at: at(0.1), failed_at: at(5), ...more });
  const copy = more => backupsSection(server(more), at(0));
  assert.deepEqual([copy({}), copy({ failed_at: at(0) }), copy({ kept_at: at(2), failed_at: null })].map(s => [s.status, s.rows[1].status]), [['not_measured', 'ok'], ['warning', 'warning'], ['warning', 'warning']]);
  const busy = databaseSection(report(), { state: 'off' }, server({ used: 48, long: 1 }), at(0));
  assert.deepEqual(['Connections in use', 'Questions open over 30 seconds'].map(name => rowOf(busy, 'name', name).status), ['warning', 'warning']);
  assert.equal(rowOf(databaseSection(report(), { state: 'off' }, null, at(0)), 'name', 'Connections and long questions').status, 'not_measured');
});

test('connections of other accounts are counted when Postgres hides what they are doing', async () => {
  answering(() => Response.json(engineSays));
  await db.exec('create role plain_reader; set role plain_reader');
  try {
    // Without the right to read other accounts, their kind and their state both come back empty.
    const { database } = (await buildHealthDetails(env, report(), now)).sections;
    assert.match(rowOf(database, 'name', 'Connections in use').value, /^1 of /);
    assert.match(rowOf(database, 'name', 'Questions open over 30 seconds').note, /^1 connection could not be looked into/);
  } finally { await db.exec('reset role'); }
});

test('sign-ins: many on one account is a warning, without the person', async () => {
  const { sign_ins } = (await buildHealthDetails(env, report(), now)).sections;
  assert.equal(sign_ins.status, 'warning');
  assert.deepEqual(sign_ins.rows.map(r => [r.who, r.count]), [['Cleaner account', 12], ['203.0.113.*', 12]]);
  assert.equal(signInsSection([], at(0)).status, 'ok');
  assert.equal(shortAddress('2001:db8:aa:bb::1'), '2001:db8:aa:*');
  assert.equal(plainReason('Failed for "Example Guest" at a@b.com, 0123456789'), 'Failed for [...] at [email], [number]');
  assert.equal(plainReason('Key (name)=(Example Guest) exists, RM 1,200.50 due'), 'Key (name)=[...] exists, [amount] due');
});

test('a hub that refuses or does not answer never throws', async () => {
  const hub = { base: 'https://hub.test', key: 'k' };
  answering(() => new Response('', { status: 404 }));
  assert.equal(await sendHealthDetails(env, hub, report()), false);
  answering(() => new Error('down'));
  assert.equal(await sendHealthDetails(env, hub, report()), false);
  const calls = answering(() => Response.json({ ok: true, requests: [] }, { status: 201 }));
  assert.equal(await sendHealthDetails(env, hub, report()), true);
  assert.equal(calls[0].url, 'https://hub.test/api/v1/sys/health/details');
  assert.ok(calls[0].init.body.length < 256_000);
});

test('the report is answered without waiting for the details, and keeps its answer when they fail', async () => {
  const calls = answering(url => (url.endsWith('/details') ? new Error('down') : Response.json({ ok: true })));
  const later = [];
  const res = await onRequestPost({
    request: new Request('https://conts.test/api/system/health/hub-report', { method: 'POST', headers: { authorization: 'Bearer key' } }),
    env: { ...env, IT_HUB_URL: 'https://hub.test', IT_HUB_API_KEY: 'key' }, waitUntil: p => later.push(p),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).sent, true);
  assert.equal(calls.some(c => c.url.endsWith('/details')), false);
  await Promise.all(later);
  assert.equal(calls.filter(c => c.url.endsWith('/details')).length, 1);
});
