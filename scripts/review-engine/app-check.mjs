// Proves the app and the copy of its engine together, as a store reviewer uses them: what changes in the app after the
// engine copy was built (a repair picked up, reopened or added, a unit added) is known to the engine copy when a repair
// receipt is handed in or a utility bill is sent for payment. screens-check.mjs runs the engine alone.
//
//   npm run build
//   SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/app-check.mjs
//
// Needs: a local Postgres 16 it may create databases in, pg_dump (PG_DUMP), PostgREST and openssl on the PATH, and the
// packages (npm ci at the root and in engine/backend). REVIEW_PORT moves the seven ports it uses. It touches nothing hosted.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildCopy, buildStructure, freshDatabase, isLoopback, open, REVIEW_LOGIN } from './lib.mjs';
import { ROOT, startStack } from './local-stack.mjs';
import { OFFICE } from '../lib/review-seed.mjs';

const scratch = process.env.SCRATCH_DATABASE_URL ?? '';
if (!isLoopback(scratch)) { console.error('SCRATCH_DATABASE_URL must be a Postgres server on this machine.'); process.exit(1); }
const port = Number(process.env.REVIEW_PORT) || 55701;
const [frontPort, appPort, appInspector] = [port + 4, port + 5, port + 6];
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
const as = (url, user, password) => { const u = new URL(url); u.username = user; u.password = password; return u.href; };

// The app's database with its review copy, and the engine copy, each built by its own script.
const password = `Rv${randomBytes(10).toString('hex')}7`, pin = '582914';
const appDb = await freshDatabase(scratch, 'review_app_side');
const node = (script, args, env) => execFileSync(process.execPath, [script, ...args], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } });
node('scripts/ci-api-db.mjs', [], { CI_DB_URL: appDb });
node('scripts/review-setup.mjs', ['--apply', '--confirm=BUILD-REVIEW-COPY'], { DATABASE_URL: appDb, REVIEW_PASSWORD: password, REVIEW_PIN: pin, REVIEW_DB_PASSWORD: '' });
const engineDb = await freshDatabase(scratch, 'review_engine_side');
const loginPassword = randomBytes(24).toString('hex');
await buildCopy({ url: engineDb, structure: await buildStructure(scratch, process.env.PG_DUMP || 'pg_dump'), today, password: loginPassword });
const admin = open(engineDb);
await admin.unsafe('alter role service_role bypassrls'); // as on a hosted project

const tmp = mkdtempSync(path.join(tmpdir(), 'review-app-'));
const failures = [];
let checks = 0, app = null, front = null, log = '';
const check = (name, ok, detail = '') => { checks++; if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };
const stack = await startStack({ databaseUrl: as(engineDb, REVIEW_LOGIN, loginPassword), restUrl: engineDb, port });
try {
  // The app takes an engine copy on https only: a front with a certificate made here, which the app is told to trust.
  const [caKey, ca, key, ask, cert, ext] = ['ca.key', 'ca.pem', 'site.key', 'site.csr', 'site.pem', 'site.ext'].map((f) => path.join(tmp, f));
  const openssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore' });
  writeFileSync(ext, 'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n');
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Local check', '-keyout', caKey, '-out', ca);
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', key, '-out', ask);
  openssl('x509', '-req', '-in', ask, '-CA', ca, '-CAkey', caKey, '-CAcreateserial', '-days', '2', '-extfile', ext, '-out', cert);
  front = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const to = request(new URL(req.url, stack.url), { method: req.method, headers: req.headers }, (a) => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
    to.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(to);
  });
  await new Promise((resolve, reject) => front.once('error', reject).listen(frontPort, '127.0.0.1', resolve));

  // This checkout, with the review binding and without the live engine's addresses.
  const site = path.join(tmp, 'site');
  execFileSync('mkdir', [site]);
  for (const name of ['dist', 'functions', 'src', 'node_modules', 'package.json', 'tsconfig.json']) symlinkSync(path.join(ROOT, name), path.join(site, name));
  const toml = readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8').replace(/\[\[hyperdrive\]\]\nbinding = "REVIEW_HYPERDRIVE"\nid = "\w*"\n/, '')
    .replace(/^(\w+) = "https:\/\/[^"]*"$/gm, '$1 = "https://blocked.invalid"');
  writeFileSync(path.join(site, 'wrangler.toml'), `${toml}\n[[hyperdrive]]\nbinding = "REVIEW_HYPERDRIVE"\nid = "${'0'.repeat(32)}"\n`);
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true', NODE_EXTRA_CA_CERTS: ca,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: as(appDb, 'pos_app', 'local'), CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_REVIEW_HYPERDRIVE: as(appDb, 'pos_review', 'local') };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.DATABASE_URL;
  const vars = { SESSION_SECRET: randomBytes(32).toString('hex'), REVIEW_SCM_ENGINE_API: `https://localhost:${frontPort}`, REVIEW_SCM_ENGINE_SITE: 'https://copy-screens.example', REVIEW_SCM_ENGINE_SSO_SECRET: stack.ssoSecret };
  app = spawn(process.execPath, [path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), 'pages', 'dev', 'dist', '--ip', '127.0.0.1', '--port', String(appPort), '--inspector-port', String(appInspector),
    '--persist-to', path.join(tmp, 'state'), ...Object.entries(vars).flatMap(([k, v]) => ['--binding', `${k}=${v}`])], { cwd: site, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (d) => { log += d; });
  const base = `http://localhost:${appPort}`;
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${appPort}/api/settings/public`).then((r) => r.ok, () => false)) break;
    if (i > 120 || app.exitCode !== null) throw new Error('the app did not start');
    await new Promise((r) => setTimeout(r, 1000));
  }

  const call = async (method, address, cookie, body) => {
    const form = body instanceof FormData;
    const res = await fetch(base + address, { method, headers: { origin: base, ...(cookie ? { cookie } : {}), ...(form || body === undefined ? {} : { 'content-type': 'application/json' }) }, body: form || body === undefined ? body : JSON.stringify(body) });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text: text.slice(0, 300), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  /** Answered as done and, where `field` names one, with that in the answer. */
  const did = (name, r, field = () => true) => { check(name, r.status >= 200 && r.status < 300 && !!field(r.json), `${r.status} ${r.text}`); return r.json; };
  const office = (await call('POST', '/api/auth/login', null, { email: OFFICE.email, password })).cookie;
  const technician = (await call('POST', '/api/auth/login-pin', null, { employeeId: 'EMP-9002', pin })).cookie;
  check('the office and the technician sign in', office && technician);

  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmW9gAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
  const receipt = async (what, job, payBack = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ kind: 'purchase', amountSen: '1500', vendorName: 'Sample Hardware', receiptId: crypto.randomUUID(), ...payBack })) form.append(k, v);
    form.append('file', png, 'receipt.png');
    const r = await call('POST', `/api/maintenance/issues/${job}/documents`, technician, form);
    did(`a receipt on ${what} is handed in`, r, (j) => j.receipt?.receiptNo);
    const [line] = await admin`select l.unit_id from scm.staff_receipt_lines l where l.maintenance_issue_id = ${job}`;
    check('...filed against that job and its unit', !!line?.unit_id, JSON.stringify(line ?? null));
  };
  const jobsListed = async () => ((await call('GET', '/api/claims/jobs', technician)).json?.jobs ?? []).map((j) => j.id);

  await receipt('a job that was the technician\'s from the start', 'rv-repair-1');
  did('the technician picks up an open job', await call('POST', '/api/field/repairs/rv-repair-3/pick', technician));
  check('...it is on his list of jobs to claim for', (await jobsListed()).includes('rv-repair-3'));
  await receipt('the job just picked up', 'rv-repair-3', { payBack: 'finance', bankName: 'Maybank', accountNo: '1234567890', accountName: 'Demo Technician' });
  did('the office reopens a finished job', await call('PATCH', '/api/maintenance/issues/rv-repair-4', office, { state: 'reopened' }));
  await receipt('the job reopened', 'rv-repair-4');
  check('...and it is on his list', (await jobsListed()).includes('rv-repair-4'));

  const unit = did('the office adds a unit', await call('POST', '/api/units', office, { buildingId: 'rv-prop-1', ownerId: 'rv-owner-1', unitCode: 'C-20-01' }))?.id;
  const job = did('the technician reports a repair in it', await call('POST', '/api/maintenance/issues', technician, { mine: true, taskTypeId: 'rv-kind-small', unitId: unit }))?.id;
  await receipt('a repair in the unit just added', job);
  const month = today.slice(0, 7);
  const bill = await call('POST', '/api/expenses/utilities', office, { month, rows: [{ unitId: unit, kind: 'electricity', amount: 4300, chargeTo: 'the_conts' }] });
  did('an electricity bill is entered for the unit just added', bill);
  const [expense] = await open(appDb)`select id from review.expenses where unit_id = ${unit} and category = 'electricity'`;
  const sent = await call('POST', '/api/expenses/utilities/payment-requests', office, { expenseIds: [expense?.id], provider: 'Electricity' });
  did('...and is sent for payment', sent, (j) => j.requestNo);
  // The bill's request as Utility bills > By payment request shows it, after each step.
  const shown = async () => (await call('GET', `/api/expenses/utility-listing?by=request&from=${month}&to=${month}`, office)).json?.bills?.find((b) => b.id === expense?.id)?.request;
  const shows = async (name, status, more = () => true) => { const r = await shown(); check(name, r?.no === sent.json?.requestNo && r?.status === status && more(r), JSON.stringify(r ?? null)); };
  const remove = () => call('DELETE', `/api/expenses/${expense?.id}`, office);
  const withdraw = () => call('POST', `/api/claims/requests/${sent.json?.id}/withdraw`, office, {});
  const resend = () => call('POST', `/api/expenses/utilities/payment-requests/${sent.json?.id}/resend`, office, {});
  const kept = async (name) => { const r = await remove(); check(name, r.status === 409 && r.json?.error?.code === 'ON_REQUEST', `${r.status} ${r.text}`); };
  await kept('...the bill cannot be deleted straight after, before any screen is opened');
  await shows('...and shows by payment request', 'SUBMITTED');
  did('the request is withdrawn on My claims', await withdraw());
  await shows('...and the bill shows it withdrawn', 'WITHDRAWN');
  did('it is sent again', await resend());
  await shows('...and shows with finance again', 'SUBMITTED');
  await kept('...so the bill cannot be deleted');
  await admin`update scm.payment_requests set status = 'REJECTED', reason = 'Sample reason' where id = ${sent.json?.id}`;
  await shows('a request finance rejects shows so, with the reason', 'REJECTED', (r) => r.reason === 'Sample reason');
  did('...and the bill can be deleted then', await remove());

  // The sample reading of a photo: its own for each file, the same for the same file.
  const photo = (n) => new Blob([png, new Uint8Array([n])], { type: 'image/png' });
  const paper = (file, data) => { const form = new FormData(); form.append('data', JSON.stringify(data)); form.append('file', file, 'receipt.png'); return form; };
  const read = async (n) => did(`photo ${n} is read`, await call('POST', '/api/claims/extract', technician, paper(photo(n), {})), (j) => j.amountSen > 0 && j.vendorName && j.invoiceNumber);
  const [first, same, second] = [await read(1), await read(1), await read(2)];
  check('the same photo reads the same', JSON.stringify(first) === JSON.stringify(same), JSON.stringify([first, same]));
  check('another photo reads another supplier, amount and number', ['vendorName', 'amountSen', 'invoiceNumber'].every((k) => first?.[k] !== second?.[k]), JSON.stringify([first, second]));
  const asked = async (r) => (await call('POST', '/api/claims/already-booked', technician, { amountSen: r.amountSen, name: r.vendorName, date: r.date, invoiceNumber: r.invoiceNumber, items: r.items })).json?.matches?.length;
  did('the first photo is handed in', await call('POST', '/api/claims/receipts', technician, paper(photo(1), { spendDate: first.date, amountSen: first.amountSen, vendorName: first.vendorName,
    billNo: first.invoiceNumber, billDate: first.date, billItems: first.items, lines: [{ amountSen: first.amountSen, maintenanceIssueId: 'rv-repair-1' }] })), (j) => j.receiptNo);
  const [again1, again2] = [await asked(first), await asked(second)];
  check('...the same photo again is said to be in already', again1 > 0, `${again1}`);
  check('...a second photo is not', again2 === 0, `${again2}`);
  // The number of a unit since deleted is taken by another.
  const add = () => call('POST', '/api/units', office, { buildingId: 'rv-prop-1', ownerId: 'rv-owner-1', unitCode: 'C-20-02' });
  const listed = async () => ((await call('GET', '/api/claims/units', office)).json?.units ?? []).map((u) => u.id);
  const gone = did('another unit is added', await add())?.id;
  check('...the engine copy lists it to claim for', (await listed()).includes(gone));
  did('...it is deleted', await call('DELETE', `/api/units/${gone}`, office));
  const again = did('...and added again under the same number', await add())?.id;
  check('...the engine copy lists the new one', (await listed()).includes(again));
} catch (e) {
  failures.push(`stopped: ${e.message}`);
} finally {
  if (failures.length) console.log(log.split('\n').filter((l) => /error|review rows/i.test(l)).slice(-15).join('\n'));
  if (app) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* already gone */ } }
  front?.closeAllConnections();
  front?.close();
  await stack.stop();
  await admin.end({ timeout: 5 });
  rmSync(tmp, { recursive: true, force: true });
}
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`${checks} checks, ${failures.length} failure(s).`);
process.exit(failures.length ? 1 : 0);
