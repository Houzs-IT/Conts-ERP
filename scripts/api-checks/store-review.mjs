// Store-reviewer mode (functions/_lib/review.ts, scripts/review-setup.mjs), against a real server and database.
// It starts `wrangler pages dev` itself, three times: with the review setting, without it, and with a wrong one.
//   1. the login pos_review reaches nothing outside schema review, asked directly in SQL
//   2. every GET route, asked by the reviewer with real ids, returns no marker of a real row (office and field)
//   3. every write route, asked by the reviewer with real ids, leaves every real, demo and public table as it was
//   4. a real person's session is nothing on the review side and the reverse, and no cached answer crosses
//   5. without the setting, or with a login that could read real rows, the reviewer is refused and real staff go on
//
//   CI_DB_URL=postgres://postgres@127.0.0.1:5432/ci node scripts/api-checks/store-review.mjs   (after ci-api-db.mjs and vite build)
// It writes into that throwaway database (marked rows and the review copy).
import postgres from 'postgres';
import { spawn, execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashSecret, OFFICE, CLEANER, TECHNICIAN } from '../lib/review-seed.mjs';
import { check, done } from './harness.mjs';

const DB = process.env.CI_DB_URL ?? process.env.DB_URL;
if (!DB || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB)) { console.error('Set CI_DB_URL to a local database.'); process.exit(2); }
const PORT = Number(process.env.PORT ?? 8791);
const BASE = `http://localhost:${PORT}`;
const SECRET = 'store-review-check-secret-0123456789';
const as = (user) => { const u = new URL(DB); u.username = user; u.password = user === 'pos_app' ? 'ci' : ''; return u.toString(); };
const sql = postgres(DB, { max: 1, prepare: false, onnotice: () => {} });

// -- marked "real" rows, and real sign-ins ----------------------------------------------------------------------
const stamp = new Date().toISOString();
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const REAL = 'ZZREAL';
const REAL_PASSWORD = `R${randomBytes(9).toString('hex')}9`;
await sql`delete from pos.tasks where id like 'zzr-%'`;
await sql`insert into pos.owners (id, display_name, legal_name, email, created_at, updated_at) values ('zzr-owner', ${REAL + ' Owner'}, ${REAL + ' Owner'}, 'zzr-owner@example.com', ${stamp}, ${stamp}) on conflict do nothing`;
await sql`insert into pos.properties (id, name, address_line, city, state, created_at, updated_at) values ('zzr-prop', ${REAL + ' Tower'}, ${REAL + ' Road'}, ${REAL + ' City'}, 'Selangor', ${stamp}, ${stamp}) on conflict do nothing`;
await sql`insert into pos.units (id, property_id, owner_id, unit_number, unit_code, base_rate, created_at, updated_at) values ('zzr-unit', 'zzr-prop', 'zzr-owner', ${REAL + '-1'}, ${REAL + '-CODE'}, 100, ${stamp}, ${stamp}) on conflict do nothing`;
await sql`insert into pos.guests (id, full_name, email, created_at) values ('zzr-guest', ${REAL + ' Guest'}, 'zzr-guest@example.com', ${stamp}) on conflict do nothing`;
await sql`insert into pos.reservations (id, unit_id, guest_id, channel, state, check_in, check_out, notes, created_at, updated_at) values ('zzr-res', 'zzr-unit', 'zzr-guest', 'direct', 'confirmed', ${today}, ${today}::date + 2, ${REAL + ' note'}, ${stamp}, ${stamp}) on conflict do nothing`;
await sql`insert into pos.tasks (id, unit_id, kind, state, title, scheduled_for, created_at, updated_at) values ('zzr-task', 'zzr-unit', 'turnover', 'open', ${REAL + ' clean'}, ${today + 'T11:00:00+08:00'}, ${stamp}, ${stamp})`;
await sql`insert into pos.tasks (id, external_address, kind, state, title, scheduled_for, created_at, updated_at) values ('zzr-task-out', ${REAL + ' Street 9'}, 'turnover', 'open', ${REAL + ' outside clean'}, ${today + 'T12:00:00+08:00'}, ${stamp}, ${stamp})`;
await sql`insert into pos.maintenance_issues (id, unit_id, title, category, state, reported_at, created_at, updated_at) values ('zzr-repair', 'zzr-unit', ${REAL + ' leak'}, 'plumbing', 'open', ${stamp}, ${stamp}, ${stamp}) on conflict do nothing`;
const [boss] = await sql`select id, email, full_name, role from pos.users where role = 'management' and is_active = 1 and totp_enabled_at is null order by id limit 1`;
await sql`update pos.users set full_name = ${REAL + ' Boss'}, password_hash = ${await hashSecret(REAL_PASSWORD)}, must_change_password = 0 where id = ${boss.id}`;

// -- the copy, built by the setup script itself -----------------------------------------------------------------
const password = `Rv${randomBytes(10).toString('hex')}7`;
const pin = '582914';
const setup = (...args) => execFileSync(process.execPath, ['scripts/review-setup.mjs', ...args],
  { env: { ...process.env, DATABASE_URL: DB, REVIEW_PASSWORD: password, REVIEW_PIN: pin, REVIEW_DB_PASSWORD: '' }, encoding: 'utf8' });
const plan = setup();
check('without --apply the setup script only says what it would do', /Nothing was changed/.test(plan), plan);
const built = setup('--apply', '--confirm=BUILD-REVIEW-COPY');
check('the copy is built and its login is confined', /reaches the copy only/.test(built), built);
check('...and it is run again without harm', /reaches the copy only/.test(setup('--apply', '--confirm=BUILD-REVIEW-COPY')));
check('...and prints no password or PIN', !built.includes(password) && !built.includes(pin), 'a secret is in the output');

// -- 1. the database login itself -------------------------------------------------------------------------------
const review = postgres(as('pos_review'), { max: 1, prepare: false, onnotice: () => {} });
const denied = async (text) => { try { await review.unsafe(text); return ''; } catch (e) { return e.code; } };
for (const t of ['select * from pos.users', 'select * from pos.units', 'insert into pos.units (id) values (\'x\')', 'select * from demo.v_reservations',
  'select * from demo_pos.units', 'select * from pos.owners_owed(\'2027-01\')', 'select * from scm.staff', 'set role pos_app', 'create table pos.x (a int)']) {
  const code = await denied(t);
  check(`pos_review may not: ${t}`, code === '42501' || code === '3F000', code || 'it ran');
}
const bySearchPath = await review.begin(async (tx) => { await tx.unsafe('set local search_path = pos'); return (await tx`select to_regclass('users') is null as hidden`)[0].hidden; }).catch(() => true);
check('changing search_path does not open the real tables', bySearchPath);

/** Every table outside the copy, as one digest per table. */
async function picture() {
  const tables = await sql`select table_schema as s, table_name as t from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('review', 'pg_catalog', 'information_schema') order by 1, 2`;
  const out = {};
  for (const { s, t } of tables) out[`${s}.${t}`] = (await sql.unsafe(`select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as d from "${s}"."${t}" x`))[0].d;
  return out;
}
const differences = (a, b) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);

// -- the server -------------------------------------------------------------------------------------------------
let server, log = '';
async function start(reviewUrl) {
  log = '';
  server = spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', String(PORT), '--inspector-port', String(PORT + 1000), '--binding', `SESSION_SECRET=${SECRET}`,
    ...(reviewUrl ? ['--binding', `REVIEW_DATABASE_URL=${reviewUrl}`] : [])],
  { env: { ...process.env, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: as('pos_app'), WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(`${BASE}/api/settings/public`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`the server did not start:\n${log}`);
}
async function stop() {
  const gone = new Promise((r) => server.once('exit', r));
  process.kill(-server.pid, 'SIGTERM');
  await gone;
  await new Promise((r) => setTimeout(r, 1000));
}
process.on('exit', () => { try { process.kill(-server.pid, 'SIGKILL'); } catch { /* already gone */ } });

async function call(method, path, { cookie, body } = {}) {
  const r = await fetch(BASE + path, { method, redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), origin: BASE, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}

const hmac = (key, v) => createHmac('sha256', key).update(v).digest('base64url');
const reviewKey = hmac(SECRET, 'store-review-session-v1');
const forge = (key, u) => { const body = Buffer.from(JSON.stringify({ ...u, exp: Date.now() + 36e5 })).toString('base64').replace(/=+$/, ''); return `tc_session=${body}.${hmac(key, body)}`; };
const verifies = (key, cookie) => { const [body, sig] = cookie.slice('tc_session='.length).split('.'); return hmac(key, body) === sig; };

const routes = (name) => {
  const text = readFileSync('functions/_lib/apiRoutes.generated.ts', 'utf8');
  const part = text.split(`export function ${name}()`)[1].split('\n}\n')[0];
  return [...part.matchAll(/path: '([^']+)', method: '([^']*)'/g)].map((m) => ({ path: m[1], method: m[2] }));
};
/** A route's address with real ids in its parameters. */
const realId = (path) => /reservation|booking/.test(path) ? 'zzr-res' : /owner/.test(path) ? 'zzr-owner' : /guest/.test(path) ? 'zzr-guest'
  : /propert/.test(path) ? 'zzr-prop' : /task|housekeeping|field|cleaning/.test(path) ? 'zzr-task' : /maintenance|repair/.test(path) ? 'zzr-repair'
    : /user|staff|employee/.test(path) ? boss.id : 'zzr-unit';
const address = (path) => path.replace(/:\w+\*?/g, realId(path));
const SEARCH = `?q=${REAL}&search=${REAL}&from=${today.slice(0, 8)}01&to=${today}&month=${today.slice(0, 7)}&date=${today}&unitId=zzr-unit&ownerId=zzr-owner`;

/** Every GET route, plain and searching; the answers holding a marker. The marker asked for may be echoed back. */
async function readAll(cookie) {
  const leaks = [], statuses = {}, broken = new Set();
  for (const r of routes('apiRoutes')) {
    for (const q of ['', SEARCH]) {
      const res = await call('GET', `/api${address(r.path.replace(/^\/api/, ''))}${q}`, { cookie });
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      if (res.status === 500) broken.add(r.path);
      const found = res.text.replaceAll(`"${REAL}"`, '""').match(/ZZREAL[- ][A-Za-z0-9]+[^"]{0,30}/);
      if (found) leaks.push(`${r.path}: ${found[0]}`);
    }
  }
  return { leaks, statuses, broken: [...broken] };
}

try {
  await start(as('pos_review'));

  // -- the real side warms its caches first ---------------------------------------------------------------------
  const realLogin = await call('POST', '/api/auth/login', { body: { email: boss.email, password: REAL_PASSWORD } });
  check('a real person signs in as before', realLogin.status === 200 && !!realLogin.cookie, `${realLogin.status} ${realLogin.text.slice(0, 200)}`);
  const realUnits = await call('GET', '/api/units', { cookie: realLogin.cookie });
  check('...and sees the real units', realUnits.text.includes(`${REAL}-1`), realUnits.text.slice(0, 200));
  const realSweep = await readAll(realLogin.cookie);
  check('the markers are visible to the sweep (a real session finds them)', realSweep.leaks.length > 10, `${realSweep.leaks.length} routes show a marker`);

  // -- sign-ins -------------------------------------------------------------------------------------------------
  const office = await call('POST', '/api/auth/login', { body: { email: ' Store.Reviewer@theconts.com ', password } });
  check('the reviewer signs in to the office', office.status === 200 && !!office.cookie, `${office.status} ${office.text.slice(0, 200)}`);
  const cleaner = await call('POST', '/api/auth/login-pin', { body: { employeeId: '9001', pin } });
  const technician = await call('POST', '/api/auth/login-pin', { body: { employeeId: 'emp-9002', pin } });
  check('the reviewer signs in as cleaner and as technician', cleaner.status === 200 && technician.status === 200, `${cleaner.status} ${cleaner.text.slice(0, 150)} / ${technician.status}`);
  check('a real cookie carrying the sign-in does not change which side it names', (await call('POST', '/api/auth/login', { cookie: realLogin.cookie, body: { email: OFFICE.email, password } })).status === 200);
  check('a wrong reviewer password is refused', (await call('POST', '/api/auth/login', { body: { email: OFFICE.email, password: `${password}x` } })).status === 401);

  const before = await picture();

  // -- 2. every read --------------------------------------------------------------------------------------------
  const units = await call('GET', '/api/units', { cookie: office.cookie });
  check('the reviewer sees the invented units', units.status === 200 && units.text.includes('rv-unit-1') && !units.text.includes('zzr-unit'), units.text.slice(0, 200));
  for (const [who, cookie] of [['office', office.cookie], ['cleaner', cleaner.cookie], ['technician', technician.cookie]]) {
    const { leaks, statuses, broken } = await readAll(cookie);
    check(`${who} reviewer: no GET route shows a real row`, leaks.length === 0, leaks.slice(0, 5).join(' | '));
    // A route that fails for a real person too (a made-up id, say) is not the copy's doing.
    const own500 = broken.filter((p) => !realSweep.broken.includes(p));
    check(`${who} reviewer: no GET route breaks that works for a real person`, own500.length === 0, own500.join(', '));
    console.log(`      ${who}: ${JSON.stringify(statuses)}`);
  }
  for (const [path, cookie, mark] of [['/api/field/tasks', cleaner.cookie, 'Turnover clean'], ['/api/field/repairs', technician.cookie, 'Kitchen tap'], ['/api/reservations', office.cookie, 'rv-res-'], ['/api/owners', office.cookie, 'Example Owner']]) {
    const res = await call('GET', path, { cookie });
    check(`the invented data is on ${path}`, res.status === 200 && res.text.includes(mark), `${res.status} ${res.text.slice(0, 200)}`);
  }
  const byId = await call('GET', '/api/units/zzr-unit', { cookie: office.cookie });
  check('a real unit asked by id is not found', byId.status === 404, `${byId.status} ${byId.text.slice(0, 150)}`);
  const engine = await call('GET', '/api/supply-chain/engine', { cookie: office.cookie });
  check('the menu is told there is no supply chain engine', engine.status === 200 && engine.json?.enabled === false, engine.text);
  for (const [method, path] of [['GET', '/api/supply-chain/sso'], ['POST', '/api/supply-chain/sso'], ['GET', '/api/Supply-Chain//sso'], ['GET', '/api/claims'], ['GET', '/api/mcp'], ['POST', '/api/demo'], ['POST', '/api/integrations'], ['POST', '/api/account/password'], ['GET', '/api/meetings']]) {
    const res = await call(method, path, { cookie: office.cookie, body: method === 'POST' ? {} : undefined });
    check(`refused to the reviewer: ${method} ${path}`, res.status === 403 && res.json?.error?.code === 'REVIEW_ACCOUNT', `${res.status} ${res.text.slice(0, 120)}`);
  }

  // -- 3. every write -------------------------------------------------------------------------------------------
  const own = await call('POST', '/api/expenses', { cookie: office.cookie, body: { unitId: 'rv-unit-1', category: 'consumables', amount: 100, incurredOn: today, chargeTo: 'the_conts', description: 'RVWRITE check' } });
  const [{ n }] = await sql`select count(*)::int as n from review.expenses where description = 'RVWRITE check'`;
  check('a reviewer write is kept on the review side', own.status < 300 && n === 1, `${own.status} ${own.text.slice(0, 200)}`);
  const statuses = {};
  const broken = [];
  const body = { id: 'zzr-unit', unitId: 'zzr-unit', ownerId: 'zzr-owner', reservationId: 'zzr-res', taskId: 'zzr-task', guestId: 'zzr-guest', propertyId: 'zzr-prop',
    userId: boss.id, email: boss.email, name: 'RVWRITE', title: 'RVWRITE', description: 'RVWRITE', notes: 'RVWRITE', action: 'complete', state: 'resolved',
    category: 'plumbing', amount: 1, date: today, checkIn: today, checkOut: today, incurredOn: today, month: today.slice(0, 7) };
  // Signing out last: it ends the session the rest of the sweep uses.
  // A request that names a REAL account is that account's side, as from anyone on the internet: not sent here.
  const named = /^\/api\/(auth\/(login|login-pin|forgot-password|forgot-pin)|connect\/verify-login)$/;
  const writes = routes('apiWriteRoutes').filter((r) => !named.test(r.path)).sort((a, b) => /logout|sign-out/.test(a.path) - /logout|sign-out/.test(b.path));
  for (const [cookie, list] of [[office.cookie, writes], [cleaner.cookie, writes], [technician.cookie, writes]]) {
    for (const r of list) {
      const method = r.method || 'POST';
      const res = await call(method, `/api${address(r.path.replace(/^\/api/, ''))}`, { cookie, body: method === 'DELETE' ? undefined : body });
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      if (res.status === 500) { broken.push(`${method} ${r.path}`); if (process.env.SHOW) console.log(method, r.path, res.text.slice(0, 200)); }
    }
  }
  console.log(`      writes: ${JSON.stringify(statuses)}; 500 on: ${[...new Set(broken)].join(', ') || 'none'}`);
  const changed = differences(before, await picture());
  check('after every read and write by the reviewer, every table outside the copy is as it was', changed.length === 0, changed.join(', '));

  // -- 4. sessions and caches -----------------------------------------------------------------------------------
  const office2 = await call('POST', '/api/auth/login', { body: { email: OFFICE.email, password } });
  check('the reviewer\'s own password and account survived the sweep', office2.status === 200, `${office2.status} ${office2.text.slice(0, 200)}`);
  check('neither side\'s cookie verifies with the other\'s key', !verifies(SECRET, office2.cookie) && !verifies(reviewKey, realLogin.cookie));
  const stolen = await call('GET', '/api/units', { cookie: forge(SECRET, { userId: OFFICE.id, email: OFFICE.email, role: 'management', fullName: 'x' }) });
  check('the reviewer\'s identity signed with the real key is nobody', stolen.status === 401, `${stolen.status}`);
  const crossed = await call('GET', '/api/units', { cookie: forge(reviewKey, { userId: boss.id, email: boss.email, role: 'management', fullName: 'x' }) });
  check('a real person\'s identity signed with the review key is nobody', crossed.status === 401, `${crossed.status} ${crossed.text.slice(0, 100)}`);
  const after = await call('GET', '/api/units', { cookie: realLogin.cookie });
  check('the real person still sees the real units, none of the invented ones', after.text.includes(`${REAL}-1`) && !after.text.includes('rv-unit'), after.text.slice(0, 200));
  let mixed = '';
  for (const path of ['/api/dashboard', '/api/analytics', '/api/units', '/api/field/units', '/api/housekeeping/board', '/api/calendar']) {
    const real = await call('GET', path, { cookie: realLogin.cookie });
    const rev = await call('GET', path, { cookie: office2.cookie });
    const again = await call('GET', path, { cookie: realLogin.cookie });
    if (rev.text.includes(REAL) || /rv-unit|Sample Heights/.test(again.text) || /rv-unit|Sample Heights/.test(real.text)) mixed += `${path} `;
  }
  check('asked one after the other, no cached answer crosses', !mixed, mixed);
  // The answers that are kept between requests carry when they were worked out: each side has its own.
  for (const path of ['/api/dashboard/kpis', '/api/dashboard/trend', '/api/analytics']) {
    const real = await call('GET', path, { cookie: realLogin.cookie });
    const rev = await call('GET', path, { cookie: office2.cookie });
    check(`${path}: the reviewer is not handed the figures kept for a real person`, real.status === 200 && rev.status === 200 && !!real.json?.cachedAt
      && real.json.cachedAt !== rev.json?.cachedAt, `${real.status}/${rev.status} ${real.json?.cachedAt} ${rev.json?.cachedAt}`);
  }
  await stop();

  // -- 5. the setting missing, or wrong -------------------------------------------------------------------------
  for (const [name, url] of [['without the setting', null], ['with a login that can read the real tables', as('pos_app')], ['with the owner connection string', DB], ['with a database that does not answer', 'postgres://pos_review@127.0.0.1:1/none']]) {
    await start(url);
    for (const [path, sent] of [['/api/auth/login', { email: OFFICE.email, password }], ['/api/auth/login-pin', { employeeId: CLEANER.employeeId, pin }], ['/api/auth/login-pin', { employeeId: TECHNICIAN.employeeId, pin }]]) {
      const res = await call('POST', path, { body: sent });
      check(`${name}: ${path} refuses the reviewer`, res.status === 503 && !res.cookie, `${res.status} ${res.text.slice(0, 120)}`);
    }
    const old = await call('GET', '/api/units', { cookie: office2.cookie });
    check(`${name}: a reviewer session is refused, not sent to the real database`, [401, 503].includes(old.status) && !old.text.includes(REAL), `${old.status} ${old.text.slice(0, 120)}`);
    const real = await call('POST', '/api/auth/login', { body: { email: boss.email, password: REAL_PASSWORD } });
    const list = await call('GET', '/api/units', { cookie: real.cookie });
    check(`${name}: a real person signs in and works as before`, real.status === 200 && list.text.includes(`${REAL}-1`), `${real.status} ${list.status}`);
    await stop();
  }
} catch (e) {
  check('the check ran to the end', false, e.stack ?? e.message);
  console.log(log.slice(-4000));
}
await review.end();
await sql.end();
done();
