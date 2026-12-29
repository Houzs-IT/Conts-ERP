// Store-reviewer mode (functions/_lib/review.ts, scripts/review-setup.mjs), against a real server and database.
// It starts `wrangler pages dev` itself: with the REVIEW_HYPERDRIVE binding, without it, and with wrong ones. The
// binding is written into wrangler.toml for the run (wrangler pages dev reads no other file) and put back after.
//   1. the login pos_review reaches nothing outside schema review, asked directly in SQL
//   2. every GET route, asked by the reviewer with real ids, returns no marker of a real row (office and field)
//   3. every write route, asked by the reviewer with real ids, leaves every real, demo and public table as it was
//   4. a real person's session is nothing on the review side and the reverse, and no cached answer crosses
//   5. without the setting, or with a login that could read real rows, the reviewer is refused and real staff go on
//
//   CI_DB_URL=postgres://postgres@127.0.0.1:5432/ci node scripts/api-checks/store-review.mjs   (after ci-api-db.mjs and vite build)
// It writes into that throwaway database (marked rows and the review copy).
import postgres from 'postgres';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashSecret, OFFICE, CLEANER, TECHNICIAN } from '../lib/review-seed.mjs';
import { scramVerifier } from '../lib/review-clone.mjs';
import { passwordRule, pinRule } from '../lib/review-rules.mjs';
import { meetingScreens } from '../lib/review-render.mjs';
import { check, done } from './harness.mjs';

const DB = process.env.CI_DB_URL ?? process.env.DB_URL;
if (!DB || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB)) { console.error('Set CI_DB_URL to a local database.'); process.exit(2); }
const PORT = Number(process.env.PORT ?? 8791);
const BASE = `http://localhost:${PORT}`;
const SECRET = 'store-review-check-secret-0123456789';
const as = (user) => { const u = new URL(DB); u.username = user; u.password = user === 'pos_app' ? 'ci' : 'local'; return u.toString(); };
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
  { env: { ...process.env, DATABASE_URL: DB, REVIEW_PASSWORD: password, REVIEW_PIN: pin, REVIEW_DB_PASSWORD: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const plan = setup();
check('without --apply the setup script only says what it would do', /Nothing was changed/.test(plan), plan);
const built = setup('--apply', '--confirm=BUILD-REVIEW-COPY');
check('the copy is built and its login is confined', /reaches the copy only/.test(built), built);
check('...and it is run again without harm', /reaches the copy only/.test(setup('--apply', '--confirm=BUILD-REVIEW-COPY')));
check('...and prints no password or PIN', !built.includes(password) && !built.includes(pin), 'a secret is in the output');

// -- the guided run (scripts/review-setup.command): answers only, and it leaves the app alone --------------------
const scratch = mkdtempSync(join(tmpdir(), 'review-guided-'));
const guided = (...answers) => execFileSync(process.execPath, ['scripts/review-setup.mjs', '--prompt'],
  { env: { ...process.env }, input: answers.join('\n'), encoding: 'utf8' });
check('guided: without BUILD nothing is changed', /Nothing was changed/.test(guided(DB, '')));
const answered = guided(DB, 'BUILD', password, password, pin, pin);
check('guided: the copy is built and the app is not changed', /reaches the copy only/.test(answered) && /The app was not changed/.test(answered), answered);
check('...and none of the secrets is printed', ![password, pin].some((v) => answered.includes(v)), 'a secret is in the output');

// -- as .github/workflows/review-copy.yml runs it: public logs, so what is printed matters as much as what is done --
// A stand-in for Cloudflare's API: the Hyperdrive configs of the account, and what the token may do.
let rights = 'edit';
const configs = [], writes = [];
const cloudflare = createServer((req, res) => {
  let text = '';
  req.on('data', (d) => { text += d; });
  req.on('end', () => {
    const answer = (status, result) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: status === 200, result, errors: status === 200 ? [] : [{ code: status, message: 'refused' }] })); };
    const id = req.url.match(/hyperdrive\/configs\/(\w+)$/)?.[1];
    if (rights === 'none' || (rights === 'read' && req.method !== 'GET')) return answer(403);
    if (req.method === 'GET') return answer(id && !configs.some((c) => c.id === id) ? 404 : 200, id ? configs.find((c) => c.id === id) : configs);
    const body = JSON.parse(text);
    if (!body.name) return answer(400);
    writes.push({ method: req.method, body });
    const { password: _, ...origin } = body.origin;
    const config = { ...body, origin, id: id ?? 'f'.repeat(32) };
    configs.splice(0, configs.length, config);
    answer(200, config);
  });
});
await new Promise((r) => cloudflare.listen(0, '127.0.0.1', r));
const admin = new URL(DB);
admin.password ||= 'ci-admin-secret'; // trust auth ignores it; it stands for the real one in the output checks
// Not execFileSync: the stand-in above answers from this process.
const workflow = (env, ...args) => new Promise((resolve) => {
  const run = spawn(process.execPath, ['scripts/review-setup.mjs', '--public-log', ...args, '--app-login=auto'],
    { env: { ...process.env, GITHUB_ACTIONS: 'true', REVIEW_CF_API: `http://127.0.0.1:${cloudflare.address().port}`, CLOUDFLARE_API_TOKEN: 'zz-token', DATABASE_URL: admin.toString(), REVIEW_PASSWORD: '', REVIEW_PIN: '', REVIEW_DB_PASSWORD: '', ...env } });
  let out = '';
  run.stdout.on('data', (d) => { out += d; });
  run.stderr.on('data', (d) => { out += d; });
  run.on('close', (code) => resolve({ code, out }));
});
// An add-mask line is read by the runner and never shown.
const shown = (out) => out.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n');
const told = (out) => [admin.toString(), admin.password, admin.host, OFFICE.email, password, pin, 'zz-token'].filter((v) => shown(out).includes(v));
const apply = ['--apply', '--confirm=BUILD-REVIEW-COPY'];
for (const [held, says] of [['read', /may read Hyperdrive configs but NOT create them/], ['none', /may NOT read or create/]]) {
  rights = held;
  const look = await workflow({});
  check(`workflow plan, token that may ${held === 'read' ? 'only read' : 'do nothing'}: says so and changes nothing`, look.code === 0 && says.test(look.out) && /Nothing was changed/.test(look.out) && !writes.length, look.out);
  const tried = await workflow({}, ...apply);
  check('...and apply is refused before anything is written', tried.code === 1 && /Hyperdrive: Edit/.test(tried.out) && /Nothing was changed/.test(tried.out) && !writes.length, tried.out);
}
rights = 'edit';
const planned = await workflow({});
check('workflow plan: says the token may create, and makes nothing', planned.code === 0 && /may create Hyperdrive configs/.test(planned.out) && /Nothing was changed/.test(planned.out) && /in a new Hyperdrive config/.test(planned.out) && !writes.length, planned.out);
check('workflow apply without the confirm words is refused', (await workflow({}, '--apply')).code === 1 && !writes.length);
const first = await workflow({}, ...apply);
check('workflow apply: builds, reads back on a new connection and makes the config', first.code === 0 && /3 of 3 sign-ins set, 0 column\(s\) behind, 0 unsafe/.test(first.out) && writes.length === 1, first.out);
const made = writes[0]?.body;
check('...for pos_review, caching off, 5 connections', made?.name === 'conts-erp-review' && made.origin.user === 'pos_review' && made.caching.disabled === true && made.origin_connection_limit === 5, `${made?.name} ${made?.origin.user}`);
const handed = made?.origin.password ?? '';
const masked = first.out.split('\n').filter((l) => l.startsWith('::add-mask::'));
check('...the new password is masked, and shown nowhere else', handed.length >= 32 && masked.some((l) => l.endsWith(handed)) && !shown(first.out).includes(handed), 'the password is in the log');
check('...it says what wrangler.toml needs', first.out.includes(`id = "${'f'.repeat(32)}"`), first.out);
check('...and no address, connection string, password or PIN is printed', !told(planned.out + first.out).length, `${told(planned.out + first.out).length} secret value(s) printed`);
const again = await workflow({ REVIEW_PASSWORD: `${password}\n`, REVIEW_PIN: pin }, ...apply);
check('workflow run again: the app login is left alone', again.code === 0 && /left as it is/.test(again.out) && writes.length === 1 && !told(again.out).length, again.out.replaceAll(password, '***'));
const renewed = await workflow({}, '--app-login=new', ...apply);
check('workflow app_login = new: the same config is given a new password', renewed.code === 0 && writes.length === 2 && writes[1].method === 'PATCH' && writes[1].body.origin.password !== handed, renewed.out);
configs[0].origin.user = 'somebody_else';
const foreign = await workflow({}, ...apply);
check('workflow: a config of that name that is not the review login is left alone', foreign.code === 1 && /does not log in as the review login/.test(foreign.out) && writes.length === 2, foreign.out);
configs.length = 0;
const weak = await workflow({ REVIEW_PIN: '111111' }, ...apply);
check('workflow: a weak stored PIN is refused', weak.code === 1 && /REVIEW_PIN needs/.test(weak.out), weak.out);
await sql`update review.users set password_hash = 'not-set' where id = ${OFFICE.id}`;
const unset = await workflow({}, ...apply);
cloudflare.close();
// -- scripts/review-signin-secrets.mjs, with a stand-in for gh -----------------------------------------------------
const home = join(scratch, 'home');
const gh = join(scratch, 'gh.js');
writeFileSync(gh, `const a = process.argv.slice(2); require('fs').writeFileSync(${JSON.stringify(scratch)} + '/' + a[2], require('fs').readFileSync(0));`);
const signins = (...args) => spawnSync(process.execPath, ['scripts/review-signin-secrets.mjs', ...args], { env: { ...process.env, HOME: home, REVIEW_GH_JS: gh }, encoding: 'utf8' });
check('sign-ins: without --apply nothing is made', signins('REVIEW_PIN').status === 0 && !existsSync(home) && !existsSync(join(scratch, 'REVIEW_PIN')));
const stored = signins('REVIEW_PASSWORD', 'REVIEW_PIN', '--apply');
const sent = ['REVIEW_PASSWORD', 'REVIEW_PIN'].map((n) => readFileSync(join(scratch, n), 'utf8'));
check('sign-ins: both pass the rules and reach gh on its input', stored.status === 0 && !passwordRule(sent[0]) && !pinRule(sent[1]), stored.stderr);
check('...they are not printed', !sent.some((v) => `${stored.stdout}${stored.stderr}`.includes(v)), 'a secret is in the output');
check('...and are kept in a file only this user can read', (statSync(join(home, '.conts-review', 'store-sign-in.txt')).mode & 0o777) === 0o600);
signins('REVIEW_PIN', '--apply');
check('...and a second run stores the same value', readFileSync(join(scratch, 'REVIEW_PIN'), 'utf8') === sent[1]);

check('workflow: with no password stored or kept, nothing is built', unset.code === 1 && /Not set yet: the repository secret REVIEW_PASSWORD/.test(unset.out), unset.out);
setup('--apply', '--confirm=BUILD-REVIEW-COPY');
rmSync(scratch, { recursive: true, force: true });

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

// The verifier the script sends is the one PostgreSQL itself would have made of the password.
await sql.unsafe(`drop role if exists zz_scram; create role zz_scram password 'ZzScramCheck12345'`);
const [{ theirs }] = await sql`select rolpassword as theirs from pg_authid where rolname = 'zz_scram'`;
await sql.unsafe('drop role zz_scram');
const salt = Buffer.from(theirs.split('$')[1].split(':')[1], 'base64');
check('the database would store exactly the verifier the script sends', scramVerifier('ZzScramCheck12345', salt) === theirs, theirs.slice(0, 14));
check('the login holds few connections at once', (await sql`select rolconnlimit as n from pg_roles where rolname = 'pos_review'`)[0].n === 10);

// A later migration that reaches a schema nobody listed: stubbed where it can be, refused where it cannot.
await sql.unsafe(`drop schema if exists zz_elsewhere cascade; drop view if exists pos.zz_view; drop function if exists pos.zz_fn(); drop table if exists pos.zz_table;
  create schema zz_elsewhere; create table zz_elsewhere.money (amount int); insert into zz_elsewhere.money values (777);
  create function zz_elsewhere.next_no() returns int language sql as 'select 1';
  create view pos.zz_view as select amount from zz_elsewhere.money;
  create function pos.zz_fn() returns setof int language plpgsql as 'begin return query select amount from zz_elsewhere.money; end'`);
const elsewhere = setup('--apply', '--confirm=BUILD-REVIEW-COPY');
check('a view and a function over an unlisted schema are copied empty', /empty in the copy: view zz_view/.test(elsewhere) && /empty in the copy: function zz_fn/.test(elsewhere), elsewhere);
const seen = async (text) => { try { return (await review.unsafe(text)).length; } catch (e) { return e.code; } };
const [viewRows, fnRows] = [await seen('select * from review.zz_view'), await seen('select * from review.zz_fn()')];
check('...and show the reviewer nothing of it', viewRows === 0 && fnRows === 0, `view ${viewRows}, function ${fnRows}`);
await sql.unsafe(`create table pos.zz_table (n int default zz_elsewhere.next_no())`);
let refused = '';
try { setup('--apply', '--confirm=BUILD-REVIEW-COPY'); } catch (e) { refused = `${e.stderr}`; }
check('a column default calling into an unlisted schema stops the build', /UNSAFE: review zz_table depends on zz_elsewhere/.test(refused), refused || 'it was built');
await sql.unsafe(`drop view pos.zz_view; drop function pos.zz_fn(); drop table pos.zz_table; drop schema zz_elsewhere cascade`);
setup('--apply', '--confirm=BUILD-REVIEW-COPY');

// -- the server -------------------------------------------------------------------------------------------------
const TOML = readFileSync('wrangler.toml', 'utf8');
const unbound = TOML.replace(/\[\[hyperdrive\]\]\nbinding = "REVIEW_HYPERDRIVE"\nid = "\w*"\n/, '');
process.on('exit', () => writeFileSync('wrangler.toml', TOML));
let server, log = '';
/** `reviewUrl`: what REVIEW_HYPERDRIVE connects to; null leaves the binding out. */
async function start(reviewUrl, ...more) {
  log = '';
  writeFileSync('wrangler.toml', reviewUrl ? `${unbound}\n[[hyperdrive]]\nbinding = "REVIEW_HYPERDRIVE"\nid = "${'0'.repeat(32)}"\n` : unbound);
  server = spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', String(PORT), '--inspector-port', String(PORT + 1000), '--binding', `SESSION_SECRET=${SECRET}`, ...more],
  { env: { ...process.env, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: as('pos_app'), ...(reviewUrl ? { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_REVIEW_HYPERDRIVE: reviewUrl } : {}), WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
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

/** A form with files, as the screens send them. */
async function send(path, cookie, fields) {
  const form = new FormData();
  for (const [name, value] of fields) form.append(name, value, ...(value instanceof Blob ? ['sample.pdf'] : []));
  const r = await fetch(BASE + path, { method: 'POST', redirect: 'manual', headers: { cookie, origin: BASE }, body: form });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const paper = () => new Blob(['%PDF-1.4 sample'], { type: 'application/pdf' });

// Every outside address the app has a setting for points here: nothing of the reviewer's may arrive.
const arrived = [];
const outside = createServer((req, res) => { arrived.push(`${req.method} ${req.url}`); res.writeHead(503, { 'content-type': 'application/json' }); res.end('{}'); });
await new Promise((r) => outside.listen(0, '127.0.0.1', r));
const trap = `http://127.0.0.1:${outside.address().port}`;
const OUTSIDE = ['SCM_ENGINE_API', 'SCM_ENGINE_SITE', 'IT_HUB_URL'].flatMap((k) => ['--binding', `${k}=${trap}`])
  .concat(['SCM_ENGINE_SSO_SECRET', 'IT_HUB_API_KEY'].flatMap((k) => ['--binding', `${k}=zz-check-key-0123456789012345678901234567`]));

try {
  await start(as('pos_review'), ...OUTSIDE);

  // -- the real side warms its caches first ---------------------------------------------------------------------
  // Settings > Pricing changed from the built-in shares: a worker keeps them in memory.
  await sql`delete from pos.settings where key in ('locale.airbnbUplift', 'locale.bookingComUplift', 'locale.agodaUplift')`;
  for (const [key, value] of [['locale.airbnbUplift', '77'], ['locale.bookingComUplift', '88'], ['locale.agodaUplift', '99']]) {
    await sql`insert into pos.settings (key, value, updated_at) values (${key}, ${value}, ${stamp})`;
  }
  const realLogin = await call('POST', '/api/auth/login', { body: { email: boss.email, password: REAL_PASSWORD } });
  check('a real person signs in as before', realLogin.status === 200 && !!realLogin.cookie, `${realLogin.status} ${realLogin.text.slice(0, 200)}`);
  const realUnits = await call('GET', '/api/units', { cookie: realLogin.cookie });
  check('...and sees the real units', realUnits.text.includes(`${REAL}-1`), realUnits.text.slice(0, 200));
  const realSweep = await readAll(realLogin.cookie);
  check('the markers are visible to the sweep (a real session finds them)', realSweep.leaks.length > 10, `${realSweep.leaks.length} routes show a marker`);

  const shares = async (cookie) => {
    const rules = await call('GET', '/api/pricing/rules', { cookie });
    const board = await call('GET', '/api/reservations/calendar', { cookie });
    return { rules, board };
  };
  const warm = await shares(realLogin.cookie);
  check('a real person prices with their own setting', warm.board.json?.upliftShares?.airbnb === 0.77 && warm.rules.json?.units?.some((u) => u.rates?.some((r) => r.upliftShare === 0.77)),
    `${warm.board.status} ${JSON.stringify(warm.board.json?.upliftShares)}`);

  // -- sign-ins -------------------------------------------------------------------------------------------------
  await new Promise((r) => setTimeout(r, 3000)); // what the real person's requests left running has gone by now
  const beforeReviewer = arrived.length;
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
  // The two steps of the store note that need more than the lists: the cleaner's payslip, and an owner statement.
  const lastMonth = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 864e5).toISOString().slice(0, 7);
  const pay = await call('GET', `/api/field/pay?month=${lastMonth}`, { cookie: cleaner.cookie });
  check('the reviewer cleaner has last month\'s payslip', pay.status === 200 && pay.json?.payslip?.status === 'paid' && pay.json.payslip.netSen === 159065
    && pay.json.months.includes(lastMonth), `${pay.status} ${pay.text.slice(0, 300)}`);
  const made = await call('POST', '/api/statements/generate', { cookie: office.cookie, body: { period: lastMonth, ownerIds: ['rv-owner-1'] } });
  const statementId = made.json?.statements?.find((x) => x.ownerId === 'rv-owner-1')?.id;
  check('the reviewer generates an owner statement for last month', made.status < 300 && !!statementId, `${made.status} ${made.text.slice(0, 300)}`);
  const statement = await call('GET', `/api/statements/${statementId}`, { cookie: office.cookie });
  check('...which has lines and money in it', statement.status === 200 && /rv-res-/.test(statement.text), `${statement.status} ${statement.text.slice(0, 600)}`);
  const [terms] = await sql`select count(*) filter (where terms_source = 'contract')::int as contract, count(*)::int as units, sum(deductions)::int as deductions
    from review.statement_units where statement_id = ${statementId ?? ''}`;
  check('...on each unit\'s own contract, with that month\'s bills taken off', terms.units > 0 && terms.contract === terms.units && terms.deductions > 0, JSON.stringify(terms));

  const byId = await call('GET', '/api/units/zzr-unit', { cookie: office.cookie });
  check('a real unit asked by id is not found', byId.status === 404, `${byId.status} ${byId.text.slice(0, 150)}`);
  const engine = await call('GET', '/api/supply-chain/engine', { cookie: office.cookie });
  check('the menu is told there is no supply chain engine', engine.status === 200 && engine.json?.enabled === false, engine.text);
  for (const [method, path] of [['GET', '/api/supply-chain/sso'], ['POST', '/api/supply-chain/sso'], ['GET', '/api/Supply-Chain//sso'], ['GET', '/api/mcp'], ['POST', '/api/demo'], ['POST', '/api/integrations'], ['POST', '/api/account/password'], ['GET', '/api/public/meetings'], ['POST', '/api/system/health/hub-report']]) {
    const res = await call(method, path, { cookie: office.cookie, body: method === 'POST' ? {} : undefined });
    check(`refused to the reviewer: ${method} ${path}`, res.status === 403 && res.json?.error?.code === 'REVIEW_ACCOUNT', `${res.status} ${res.text.slice(0, 120)}`);
  }

  const own2 = await shares(office.cookie);
  const BUILT_IN = { airbnb: 0.12, booking_com: 0.18, agoda: 0.16 };
  const board = own2.board.json;
  check('the reviewer\'s shares are the built-in ones', JSON.stringify(board?.upliftShares) === JSON.stringify(BUILT_IN), JSON.stringify(board?.upliftShares));
  const priced = Object.entries(board?.uplifts ?? {}).map(([k, v]) => { const [unit, channel] = k.split(':'); return { k, v, want: Math.round(board.baseRate[unit] * BUILT_IN[channel]) }; });
  const off = priced.filter((p) => p.v !== p.want);
  check('...and so are the prices worked out from them', priced.length > 0 && off.length === 0, JSON.stringify(off.slice(0, 2)));
  const onRules = own2.rules.json?.units?.flatMap((u) => u.rates.filter((r) => r.mode === 'default').map((r) => ({ ...r, base: u.baseRate, price: u.levels[r.channel].base }))) ?? [];
  const wrong = onRules.filter((r) => r.upliftSen !== Math.round(r.base * BUILT_IN[r.channel]) || r.price !== r.base + r.upliftSen);
  check('...on the Pricing page too', onRules.length > 0 && wrong.length === 0, JSON.stringify(wrong.slice(0, 2)));

  // -- connections: the login's limit, and what a screen needs under it -----------------------------------------
  const burst = await Promise.all(['/api/units', '/api/reservations', '/api/owners', '/api/dashboard/kpis', '/api/reservations/calendar', '/api/pricing/rules', '/api/guests', '/api/analytics']
    .map((path) => call('GET', path, { cookie: office.cookie })));
  check('a screen\'s handful of requests at once are all answered', burst.every((r) => r.status === 200), burst.map((r) => r.status).join(' '));
  const held = [];
  try {
    for (let i = 0; i < 12; i++) {
      const c = postgres(as('pos_review'), { max: 1, onnotice: () => {} });
      try { await c`select 1`; held.push(c); } catch { await c.end({ timeout: 1 }); break; }
    }
    const t0 = Date.now();
    const full = await call('GET', '/api/units', { cookie: office.cookie });
    const tried = await call('POST', '/api/auth/login', { body: { email: OFFICE.email, password: 'wrong' } });
    check('with every reviewer connection taken, the reviewer is told at once', full.status === 503 && tried.status === 503 && Date.now() - t0 < 4000, `${full.status} ${tried.status} in ${Date.now() - t0} ms, ${held.length} held`);
    const meanwhile = await call('GET', '/api/units', { cookie: realLogin.cookie });
    check('...and real staff are not affected', meanwhile.status === 200, `${meanwhile.status}`);
  } finally {
    await Promise.all(held.map((c) => c.end({ timeout: 1 })));
  }

  // -- what an outside service answers for real staff, the copy answers for the reviewer ------------------------
  const ok = (name, res, test = true) => check(name, res.status >= 200 && res.status < 300 && test, `${res.status} ${res.text.slice(0, 300)}`);
  const get = (path, who = office) => call('GET', path, { cookie: who.cookie });
  const post = (path, body, who = office) => call('POST', path, { cookie: who.cookie, body });
  const month = today.slice(0, 7);
  for (const path of ['/api/claims/me', '/api/claims/suppliers', '/api/claims/units', '/api/claims/jobs', '/api/claims/formal-invoices', `/api/claims/receipts?month=${month}`, '/api/claims/requests', '/api/nav/badges']) {
    ok(`claims answer: ${path}`, await get(path));
  }
  const handed = await send('/api/claims/receipts', cleaner.cookie, [['data', JSON.stringify({ spendDate: today, amountSen: 1234, vendorName: 'RVWRITE Shop', lines: [{ amountSen: 1234 }] })], ['file', paper()]]);
  ok('the reviewer cleaner hands a receipt in', handed, !!handed.json?.receiptNo);
  const mine = await get(`/api/claims/receipts?month=${month}`, cleaner);
  const receipt = mine.json?.receipts?.find((r) => r.vendorName === 'RVWRITE Shop');
  ok('...and it lists, with its paper', mine, !!receipt?.files?.[0]);
  ok('...which opens', await get(`/api/claims/receipts/${receipt?.id}/files/${receipt?.files?.[0]?.id}`, cleaner));
  const theirs = await get(`/api/claims/receipts/${receipt?.id}/files/${receipt?.files?.[0]?.id}`, technician);
  check('...but not for the other field sign-in', theirs.status === 404, `${theirs.status}`);
  ok('the petty cash shows', await get(`/api/claims/float?month=${month}`, cleaner), true);
  ok('...and a top-up can be asked', await post('/api/claims/float/top-up-request', {}, cleaner));
  const onJob = await send('/api/maintenance/issues/rv-repair-1/documents', technician.cookie, [['kind', 'purchase'], ['amountSen', '900'], ['file', paper()]]);
  ok('the claim box in a repair job hands the receipt in', onJob, onJob.json?.receipt !== 'failed');
  const repairs = await get('/api/maintenance/issues');
  ok('...and the job shows what was bought for it', repairs, /"staffPurchasesSen":[1-9]/.test(repairs.text));
  const asked = await send('/api/claims/requests', office.cookie, [['data', JSON.stringify({ type: 'PAYMENT', payeeName: 'RVWRITE Payee', amountSen: 5000, lines: [{ amountSen: 5000 }] })], ['file', paper()]]);
  ok('the office sends a payment request', asked, !!asked.json?.requestNo);
  const sent = (await get('/api/claims/requests')).json?.requests?.find((r) => r.payeeName === 'RVWRITE Payee');
  ok('...and withdraws it', await post(`/api/claims/requests/${sent?.id}/withdraw`, {}));

  const reported = await send('/api/it-support/tickets', office.cookie, [['title', 'RVWRITE report'], ['files', paper()]]);
  ok('IT Support takes a report', reported, !!reported.json?.code);
  const opened = await get(`/api/it-support/tickets/${reported.json?.code}`);
  ok('...shows it', opened, opened.json?.ticket?.title === 'RVWRITE report');
  ok('...with its file', await get(`/api/it-support/attachments/${opened.json?.events?.[0]?.attachments?.[0]?.id}`));
  ok('...and takes a reply', await send(`/api/it-support/tickets/${reported.json?.code}/replies`, office.cookie, [['body', 'RVWRITE reply']]));
  const notTheirs = await get(`/api/it-support/tickets/${reported.json?.code}`, cleaner);
  check('...only for the person who sent it', [403, 404].includes(notTheirs.status), `${notTheirs.status}`);
  const removal = await post('/api/account/removal-request', {}, cleaner);
  ok('account removal can be asked for', removal);
  const again = await get('/api/account/removal-request', cleaner);
  ok('...and then shows as sent', again, !!again.json?.sentAt);

  ok('meetings are connected', await get('/api/meetings/status'), true);
  const rooms = await get('/api/meetings/bootstrap');
  ok('...with invented rooms', rooms, rooms.json?.rooms?.length >= 2 && rooms.json.me === OFFICE.id);
  const tomorrow = new Date(Date.now() + 864e5 + 8 * 36e5).toISOString().slice(0, 10);
  const slot = { title: 'RVWRITE meeting', roomId: 2, organizer: OFFICE.id, attendees: [], guestEmails: ['guest@example.com'], videoType: 'none', start: `${tomorrow}T06:00:00.000Z`, end: `${tomorrow}T07:00:00.000Z` };
  const booked = await post('/api/meetings/meetings', slot);
  ok('...a meeting is booked', booked, !!booked.json?.ids?.[0]);
  const twice = await post('/api/meetings/meetings', slot);
  check('...the same room at the same time is refused', twice.status === 409 && !!twice.json?.conflict, `${twice.status} ${twice.text.slice(0, 200)}`);
  const week = await get(`/api/meetings/calendar?from=${tomorrow}T00:00:00.000Z&to=${tomorrow}T23:00:00.000Z`);
  ok('...it is on the calendar', week, week.text.includes('RVWRITE meeting'));
  ok('...and cancelled', await post(`/api/meetings/meetings/${booked.json?.ids?.[0]}/cancel`, {}));
  for (const path of ['/api/meetings/mine', '/api/meetings/links', '/api/meetings/log', '/api/meetings/unread-count']) ok(`meetings answer: ${path}`, await get(path));

  // -- the technician's day: start, photograph and finish a repair, then a job of his own ------------------------
  const options = await get('/api/field/repair-options', technician);
  ok('the technician has a job list to pick from', options, /Small item/.test(options.text));
  const listedKinds = await get('/api/maintenance/task-types');
  ok('...and the office sees it', listedKinds, /Defect check/.test(listedKinds.text));
  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkJAAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
  const work = async (name, job) => {
    ok(`${name} is started`, await post(`/api/maintenance/issues/${job}/start`, {}, technician));
    const form = new FormData();
    form.append('kind', 'after');
    form.append('file', png, 'sample.png');
    const photo = await fetch(`${BASE}/api/maintenance/issues/${job}/photos`, { method: 'POST', headers: { cookie: technician.cookie, origin: BASE }, body: form });
    check(`...photographed after`, photo.status === 201, `${photo.status}`);
    ok('...and finished', await post(`/api/maintenance/issues/${job}/end`, {}, technician));
  };
  await work('a repair', 'rv-repair-2');
  const self = await post('/api/maintenance/issues', { mine: true, taskTypeId: 'rv-kind-small', unitId: 'rv-unit-5' }, technician);
  ok('the technician adds a job of his own', self, !!self.json?.id);
  await work('...which', self.json?.id);

  // -- rooms, guest booking links and repeating meetings, drawn by the screens themselves ------------------------
  const screens = await meetingScreens();
  const draws = (name, what, props) => { try { return { html: screens.draw(what, props) }; } catch (e) { check(name, false, e.message); return { html: '' }; } };
  const form = { name: 'RVWRITE Room', location: 'Sample office', address: '', floor: '3', seats: 5, equipment: ['TV'], days: [0, 1, 2, 3, 4, 5, 6], openFrom: 8, openTo: 22,
    color: '#0b8043', bufferMin: 10, maxHours: 2, advanceDays: 30, active: true, closures: [] };
  const added = await post('/api/meetings/rooms', form);
  ok('a meeting room is added', added, !!added.json?.id);
  const boot = async () => (await get('/api/meetings/bootstrap')).json;
  let room = (await boot()).rooms.find((r) => r.id === added.json?.id);
  check('...stored under the names the screens read', room?.open_from === 8 && room.open_to === 22 && room.open_days.length === 7 && room.buffer_min === 10 && room.max_hours === 2 && room.advance_days === 30, JSON.stringify(room));
  ok('...and edited', await call('PATCH', `/api/meetings/rooms/${room.id}`, { cookie: office.cookie, body: { ...form, openFrom: 7, maxHours: 4, advanceDays: 60 } }));
  const all = (await boot()).rooms;
  room = all.find((r) => r.id === added.json?.id);
  check('...the change is kept', room?.open_from === 7 && room.max_hours === 4, JSON.stringify(room));
  const page = draws('the Rooms screen draws', 'RoomsPage', { rooms: all, meetings: [], now: Date.now(), canManage: true, onEdit() {}, onAdd() {}, onBook() {} });
  check('the Rooms screen draws the invented and the added rooms', page.html.includes('RVWRITE Room') && page.html.includes('Sample Meeting Room'), page.html.slice(0, 200));
  draws('the room form opens on a stored room', 'RoomDialog', { initial: screens.roomForm(room, 0), locations: [], futureBookings: 0, saving: false, error: null, onClose() {}, onSave() {} });
  check('...and booking it can be checked against its usual hours', typeof screens.inUsualHours(room, Date.parse(`${today}T02:00:00Z`), Date.parse(`${today}T03:00:00Z`)) === 'boolean');

  const linked = await post('/api/meetings/links', { name: 'RVWRITE link', until: null, hosts: ['rv-person-1'], audience: 'anyone' });
  ok('a guest booking link is made', linked, !!linked.json?.id);
  const listed = async () => (await get('/api/meetings/links')).json.links;
  const link = (await listed()).find((l) => l.name === 'RVWRITE link');
  const table = draws('the Guest links screen draws', 'LinksPage', { links: await listed(), error: null, hasMore: false, isLoadingMore: false, onRetry() {}, onLoadMore() {}, rooms: all, people: new Map(), origin: BASE, onCreate() {}, onToggle() {}, flash() {} });
  check('...with the link on it', table.html.includes(`/book/${link?.code}`), table.html.slice(0, 200));

  const open = (path, body) => call(body ? 'POST' : 'GET', `/api/public/meetings${path}`, { body }); // a guest: no cookie
  const shown = await open(`/links/${link.code}`);
  ok('a guest opens the link without signing in', shown, shown.json?.link?.rooms?.some((r) => r.name === 'RVWRITE Room'));
  draws('the booking page draws', 'GuestBookingForm', { code: link.code, link: shown.json.link, companies: shown.json.companies, nowMs: Date.now(), onBooked() {} });
  const visitDay = new Date(Date.now() + 9 * 864e5 + 8 * 36e5).toISOString().slice(0, 10);
  const visit = { roomId: room.id, name: 'Sample Visitor', phone: '000', email: 'visitor@example.com', company: 'Sample Co', department: '', title: 'RVWRITE visit', people: 2,
    start: `${visitDay}T02:00:00.000Z`, end: `${visitDay}T03:00:00.000Z` };
  const booking = await open(`/links/${link.code}/book`, visit);
  ok('...books a room', booking, !!booking.json?.token);
  const taken = await open(`/links/${link.code}/day?day=${visitDay}`);
  ok('...the time then shows as taken', taken, taken.json?.rooms?.find((r) => r.id === room.id)?.busy.length === 1);
  ok('...the same time is refused', { status: (await open(`/links/${link.code}/book`, visit)).status === 409 ? 200 : 500, text: '' });
  ok('...the booking opens by its own address', await open(`/bookings/${booking.json.token}`));
  ok('...and is cancelled', await open(`/bookings/${booking.json.token}/cancel`, {}));
  check('...it was on the copy\'s calendar', (await get(`/api/meetings/calendar?from=${visitDay}T00:00:00Z&to=${visitDay}T23:00:00Z`)).status === 200);
  const made1 = link.code.slice(0, -1) + (link.code.endsWith('0') ? '1' : '0');
  const sentBefore = arrived.length;
  await open(`/links/${made1}`);
  check('a changed link code is not the copy\'s: it goes the way a real guest\'s does', arrived.length === sentBefore + 1 && arrived[sentBefore].includes(made1), arrived.slice(sentBefore).join(' | '));
  arrived.splice(sentBefore);
  check('the reviewer cannot use a link that is not the copy\'s', (await get('/api/public/meetings/links/conts-0123456789ab')).status === 404);
  // -- records made at the same moment ----------------------------------------------------------------------------
  const soon = new Date(Date.now() + 11 * 864e5 + 8 * 36e5).toISOString().slice(0, 10);
  const slotAt = (from, to) => ({ ...visit, start: `${soon}T${from}:00:00.000Z`, end: `${soon}T${to}:00:00.000Z` });
  const together = await Promise.all([['00', '01'], ['02', '03'], ['04', '05'], ['06', '07']].map(([a, b]) => open(`/links/${link.code}/book`, slotAt(a, b))));
  const codes = together.map((r) => r.json?.booking?.code);
  check('bookings sent together each get their own number', together.every((r) => r.status === 201) && new Set(codes).size === 4, `${together.map((r) => r.status)} ${codes}`);
  const reopened = await Promise.all(together.map((r) => open(`/bookings/${r.json?.token}`)));
  check('...and none is lost', reopened.every((r) => r.status === 200), reopened.map((r) => r.status).join(' '));
  const same = await Promise.all([1, 2, 3].map(() => open(`/links/${link.code}/book`, slotAt('09', '10'))));
  check('...the same room and time sent together is taken once', same.map((r) => r.status).sort().join() === '201,409,409', same.map((r) => r.status).join(' '));

  // -- the room's rules ------------------------------------------------------------------------------------------
  const refusedGuest = async (name, more) => {
    const r = await open(`/links/${link.code}/book`, { ...slotAt('11', '12'), ...more });
    check(`a guest may not book ${name}`, r.status === 400 && !!r.json?.error, `${r.status} ${r.text.slice(0, 200)}`);
  };
  await refusedGuest('outside the room\'s hours', { start: `${soon}T19:00:00+08:00`, end: `${soon}T23:00:00+08:00` });
  await refusedGuest('longer than the room allows', { start: `${soon}T12:00:00+08:00`, end: `${soon}T17:00:00+08:00` });
  await refusedGuest('a day in the past', { start: '2020-01-06T02:00:00.000Z', end: '2020-01-06T03:00:00.000Z' });
  await refusedGuest('further ahead than the room allows', { start: '2099-01-05T02:00:00.000Z', end: '2099-01-05T03:00:00.000Z' });
  await refusedGuest('more people than the room seats', { people: 150 });
  const noDay = await open(`/links/${link.code}/day?day=2027-99-99`);
  check('a day that does not exist is refused', noDay.status === 400, `${noDay.status}`);
  const noBody = await fetch(`${BASE}/api/public/meetings/links/${link.code}/book`, { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' }, body: 'null' });
  check('...and so is an empty booking', noBody.status === 422, `${noBody.status}`);
  const refusedStaff = async (name, more, held) => {
    const r = await post('/api/meetings/meetings', { ...slot, roomId: room.id, ...more });
    check(`staff may not book ${name}`, r.status === 409 && held(r.json?.conflict), `${r.status} ${r.text.slice(0, 300)}`);
  };
  const rule = (words) => (c) => !!c?.rules.some((x) => words.test(x));
  await refusedStaff('a time that has passed', { start: '2020-01-06T02:00:00.000Z', end: '2020-01-06T03:00:00.000Z' }, rule(/passed/));
  await refusedStaff('longer than the room allows', { start: `${soon}T12:00:00.000Z`, end: `${soon}T23:00:00.000Z` }, rule(/at most 4 hours/));
  await refusedStaff('further ahead than the room allows', { start: '2099-01-05T02:00:00.000Z', end: '2099-01-05T03:00:00.000Z' }, rule(/days ahead/));
  const first = await post('/api/meetings/meetings', { ...slot, title: 'RVWRITE first', roomId: room.id, start: `${soon}T13:00:00.000Z`, end: `${soon}T14:00:00.000Z` });
  ok('staff book after the usual hours, as the screen says they may', first);
  await refusedStaff('one person into two rooms at once', { roomId: 1, start: `${soon}T13:00:00.000Z`, end: `${soon}T14:00:00.000Z` }, (c) => c?.people.some((p) => p.key === OFFICE.id && !!p.meeting.title));
  ok('the link is turned off', await call('PATCH', `/api/meetings/links/${link.id}`, { cookie: office.cookie, body: { active: false } }));
  check('...and no longer opens', (await open(`/links/${link.code}`)).status === 404);

  const at = (days, hour) => `${new Date(Date.now() + days * 864e5 + 8 * 36e5).toISOString().slice(0, 10)}T${hour}:00:00.000Z`;
  const series = await post('/api/meetings/meetings', { ...slot, title: 'RVWRITE weekly', roomId: room.id, start: at(14, '06'), end: at(14, '07'), repeat: 'weekly', repeatUntil: at(42, '06').slice(0, 10) });
  ok('a weekly meeting books every week to its end', series, series.json?.created === 5 && series.json.skipped === 0);
  const span = `/api/meetings/calendar?from=${at(13, '00')}&to=${at(60, '00')}`;
  const weekly = async () => (await get(span)).json.meetings.filter((m) => m.title.startsWith('RVWRITE weekly'));
  check('...one series on the calendar', new Set((await weekly()).map((m) => m.seriesId)).size === 1 && (await weekly()).length === 5);
  const moved = await call('PATCH', `/api/meetings/meetings/${series.json.ids[2]}`, { cookie: office.cookie, body: { ...slot, title: 'RVWRITE weekly moved', roomId: room.id, start: at(28, '08'), end: at(28, '09'), scope: 'following' } });
  ok('"this and following" changes three', moved, moved.json?.changed === 3);
  check('...and leaves the two before', (await weekly()).filter((m) => m.title === 'RVWRITE weekly').length === 2 && (await weekly()).filter((m) => m.start.includes('T08:')).length === 3);
  ok('...and cancels them', await post(`/api/meetings/meetings/${series.json.ids[2]}/cancel`, { scope: 'following' }));
  check('...two are left', (await weekly()).length === 2);

  const me = await get('/api/auth/session');
  check('the reviewer is not shown the AI Connector', me.json?.user?.access?.aiConnector === 'none', me.text.slice(0, 200));

  ok('integrations open to look at', await get('/api/integrations'));
  const health = await get('/api/system/health');
  ok('system health opens, without the real database\'s size', health, health.text.includes('1.2 GB'));
  const kept = await post('/api/account/password', { current: password, password: `${password}Z` });
  check('a password change says the demo sign-in is kept as it is', kept.status === 403 && /kept as they are/.test(kept.json?.error?.message ?? ''), kept.text.slice(0, 200));

  const owed = await get(`/api/statements/owner-ledger?month=${lastMonth}`);
  ok('the books\' figures for owners are invented, not blank', owed, owed.json?.units?.some((u) => u.sen > 0));
  const bills = await post('/api/expenses/utilities/payment-requests', { expenseIds: ['rv-expense-2'], provider: 'Water' });
  ok('a utility bill is sent for payment in the copy', bills, !!bills.json?.requestNo);
  const billShows = async (name, status) => {
    const r = await get(`/api/expenses/utility-listing?by=request&from=${month}&to=${month}`);
    const q = r.json?.bills?.find((b) => b.id === 'rv-expense-2')?.request;
    check(name, q?.no === bills.json?.requestNo && q?.status === status, `${r.status} ${JSON.stringify(q ?? null)}`);
  };
  const dropBill = () => call('DELETE', '/api/expenses/rv-expense-2', { cookie: office.cookie });
  const billStays = async (name) => { const r = await dropBill(); check(name, r.status === 409 && r.json?.error?.code === 'ON_REQUEST', `${r.status} ${r.text.slice(0, 200)}`); };
  await billShows('...and shows by payment request', 'SUBMITTED');
  await billStays('...so the bill cannot be deleted');
  const claimed = (await get('/api/claims/requests')).json?.requests?.find((r) => r.id === bills.json?.id);
  check('...it lists on My claims, made from bills', claimed?.fromBills === true && claimed.lines?.length === 1 && !!claimed.payeeName, JSON.stringify(claimed ?? null));
  ok('...where it is withdrawn', await post(`/api/claims/requests/${bills.json?.id}/withdraw`, {}));
  await billShows('...and the bill shows it withdrawn', 'WITHDRAWN');
  ok('...it is sent again', await post(`/api/expenses/utilities/payment-requests/${bills.json?.id}/resend`, {}));
  await billShows('...and shows with finance again', 'SUBMITTED');
  await billStays('...so the bill still cannot be deleted');
  ok('...withdrawn once more', await post(`/api/claims/requests/${bills.json?.id}/withdraw`, {}));
  ok('...the bill can be deleted', await dropBill());

  const photo = (n) => new Blob([`%PDF-1.4 sample ${n}`], { type: 'application/pdf' });
  const reading = async (n) => { const r = await send('/api/claims/extract', cleaner.cookie, [['data', '{}'], ['file', photo(n)]]); ok(`paper ${n} gets a sample reading`, r, r.json?.amountSen > 0); return r.json; };
  const [one, oneAgain, two] = [await reading(1), await reading(1), await reading(2)];
  check('the same paper reads the same', JSON.stringify(one) === JSON.stringify(oneAgain), JSON.stringify([one, oneAgain]));
  check('another paper reads another supplier, amount and number', ['vendorName', 'amountSen', 'invoiceNumber'].every((k) => one?.[k] !== two?.[k]), JSON.stringify([one, two]));
  await sql`insert into review.tasks (id, external_address, external_client, kind, state, title, amount, scheduled_for, created_at, updated_at)
    values ('rv-outside-1', '9 Sample Street', 'Sample Client', 'turnover', 'open', 'Outside clean', 12000, ${today + 'T11:00:00+08:00'}, ${stamp}, ${stamp})`;
  const invoiced = await post('/api/housekeeping/cleaning-invoices', { taskIds: ['rv-outside-1'], mode: 'combine', customerName: 'Sample Client' });
  ok('an outside clean is invoiced in the copy', invoiced, !!invoiced.json?.invoice?.invoiceNo);
  ok('...and lists', await get(`/api/housekeeping/cleaning-invoices?month=${month}`), true);
  const invoiceId = invoiced.json?.invoice?.id;
  for (const [who, cookie] of [['the reviewer', office.cookie], ['staff', realLogin.cookie]]) {
    for (const what of ['jobs', 'total', 'payments']) {
      const junk = await call('POST', `/api/housekeeping/cleaning-invoices/not-an-invoice/${what}`, { cookie, body: {} });
      check(`${who}: ${what} on something that is no cleaning invoice is not found`, junk.status === 404 && junk.json?.error?.code === 'NOT_FOUND', `${junk.status} ${junk.text.slice(0, 200)}`);
    }
  }
  ok('...prints', await get(`/api/housekeeping/cleaning-invoices/${invoiceId}/print`));
  ok('...and takes a payment', await send(`/api/housekeeping/cleaning-invoices/${invoiceId}/payments`, office.cookie, [['paidAt', today], ['method', 'cash'], ['amount', '12000']]));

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

  await new Promise((r) => setTimeout(r, 2000));
  check('nothing the reviewer did reached an outside address', arrived.length === beforeReviewer, arrived.slice(beforeReviewer, beforeReviewer + 8).join(' | '));

  // -- the second step of a real sign-in, with the reviewer\'s cookie still in the browser ------------------------
  const [second] = await sql`select id, email, password_hash, totp_enabled_at from pos.users where role = 'operations_staff' and is_active = 1 and id <> ${boss.id} order by id limit 1`;
  await sql`update pos.users set password_hash = ${await hashSecret(REAL_PASSWORD)}, totp_enabled_at = ${stamp}, must_change_password = 0, failed_attempts = 0, locked_until = null where id = ${second.id}`;
  const step1 = await call('POST', '/api/auth/login', { cookie: office.cookie, body: { email: second.email, password: REAL_PASSWORD } });
  const step2 = await call('POST', '/api/auth/login-2fa', { cookie: office.cookie, body: { challenge: step1.json?.challenge, code: 'not-a-code' } });
  check('a real person\'s second step goes to the real side', step1.json?.twoStep === true && step2.json?.error?.code === 'INVALID_CODE', `${step1.status} then ${step2.status} ${step2.text.slice(0, 160)}`);
  await sql`update pos.users set password_hash = ${second.password_hash}, totp_enabled_at = ${second.totp_enabled_at}, failed_attempts = 0, locked_until = null where id = ${second.id}`;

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
  await sql.unsafe('grant select on public.pos_migrations to pos_review');
  // Takes the connection and never says a word, as a database that cannot be reached behind Hyperdrive does.
  const silent = tcpServer((socket) => socket.on('error', () => {}));
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  const owner = new URL(DB);
  owner.password ||= 'local';
  // The Pages secret an earlier version connected with may still be there: with no binding it opens nothing.
  for (const [name, url, ...more] of [['with a login since given a public table', as('pos_review')], ['without the binding', null],
    ['with only the old secret', null, '--binding', `REVIEW_DATABASE_URL=${as('pos_review')}`], ['with a login that can read the real tables', as('pos_app')],
    ['with the owner connection string', owner.toString()], ['with a database that refuses', 'postgres://pos_review:local@127.0.0.1:1/none'],
    ['with a database that does not answer', `postgres://pos_review:local@127.0.0.1:${silent.address().port}/none`]]) {
    await start(url, ...more);
    for (const [path, sent] of [['/api/auth/login', { email: OFFICE.email, password }], ['/api/auth/login-pin', { employeeId: CLEANER.employeeId, pin }], ['/api/auth/login-pin', { employeeId: TECHNICIAN.employeeId, pin }]]) {
      const t0 = Date.now();
      const res = await call('POST', path, { body: sent });
      check(`${name}: ${path} refuses the reviewer`, res.status === 503 && !res.cookie && Date.now() - t0 < 12_000, `${res.status} in ${Date.now() - t0} ms ${res.text.slice(0, 120)}`);
    }
    const old = await call('GET', '/api/units', { cookie: office2.cookie });
    check(`${name}: a reviewer session is refused, not sent to the real database`, [401, 503].includes(old.status) && !old.text.includes(REAL), `${old.status} ${old.text.slice(0, 120)}`);
    const real = await call('POST', '/api/auth/login', { body: { email: boss.email, password: REAL_PASSWORD } });
    const list = await call('GET', '/api/units', { cookie: real.cookie });
    check(`${name}: a real person signs in and works as before`, real.status === 200 && list.text.includes(`${REAL}-1`), `${real.status} ${list.status}`);
    await stop();
    if (url === as('pos_review')) await sql.unsafe('revoke select on public.pos_migrations from pos_review');
  }
  silent.close();
} catch (e) {
  check('the check ran to the end', false, e.stack ?? e.message);
  console.log(log.slice(-4000));
}
await review.end();
await sql.end();
done();
