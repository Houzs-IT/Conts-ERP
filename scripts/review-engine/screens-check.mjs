// Proves the review copy with the running engine: builds it into a scratch database on this machine, starts the engine
// over it, signs in as the reviewer the way the app does, and checks what every phone screen shows as it opens: its
// list call answers with a row, the app's menu does not hide it, and a phone-size browser shows the invented record and
// no refusal or empty message (screens-walk.mjs).
//
//   SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/screens-check.mjs
//
// Needs: a local Postgres 16 it may create databases in, pg_dump (PG_DUMP), PostgREST on the PATH, Google Chrome
// (CHROME), and the engine's packages (npm ci in engine/backend and engine/frontend). REVIEW_PORT moves the four ports
// the engine uses; WALK_OUT keeps each screen's words and picture. It touches nothing hosted.
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildCopy, buildStructure, freshDatabase, isLoopback, open, REVIEW_LOGIN } from './lib.mjs';
import { ROOT, startStack } from './local-stack.mjs';
import { CLAIMS, SCREENS } from './screens.mjs';
import { menuHidden, walkScreens } from './screens-walk.mjs';
import { OFFICE, CLEANER, TECHNICIAN } from '../lib/review-seed.mjs';

const scratch = process.env.SCRATCH_DATABASE_URL ?? '';
if (!isLoopback(scratch)) { console.error('SCRATCH_DATABASE_URL must be a Postgres server on this machine.'); process.exit(1); }
const port = Number(process.env.REVIEW_PORT) || 55691;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());

const chromeBin = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const FRONTEND = path.join(ROOT, 'engine/frontend');
// The screens as this checkout has them.
execFileSync(process.execPath, [path.join(FRONTEND, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], { cwd: FRONTEND, stdio: ['ignore', 'ignore', 'inherit'] });
const AREAS = readFileSync(path.join(ROOT, 'functions/_lib/scmEngine.ts'), 'utf8')
  .match(/const ENGINE_AREAS = \[([^\]]+)\]/)[1].match(/\w+/g);

const structure = await buildStructure(scratch, process.env.PG_DUMP || 'pg_dump');
const url = await freshDatabase(scratch, 'review_screens');
const password = randomBytes(24).toString('hex');
await buildCopy({ url, structure, today, password });
// A hosted project's service role passes row security; a plain local role does not.
const admin = open(url);
await admin.unsafe('alter role service_role bypassrls');
await admin.end({ timeout: 5 });

// A database that holds anything this build did not make is left alone.
const other = await freshDatabase(scratch, 'review_refusal');
const held = open(other);
await held.unsafe('create table public.kept (id int)');
await held.end({ timeout: 5 });
const refused = await buildCopy({ url: other, structure, today, password }).then(() => false, (e) => /did not make/.test(e.message));
if (!refused) { console.log('FAIL a database with tables of its own was not refused'); process.exit(1); }

const failures = [];
let calls = 0;
let walked = [];
// The engine signs in to the database as the review login, so its rights on the copy are proved too.
const asApp = new URL(url);
asApp.username = REVIEW_LOGIN;
asApp.password = password;
const stack = await startStack({ databaseUrl: asApp.href, restUrl: url, port });
try {
  const sign = (claims) => {
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${body}.${createHmac('sha256', stack.ssoSecret).update(body).digest('base64url')}`;
  };
  const check = async (label, address, key, headers) => {
    calls++;
    const res = await fetch(stack.url + address, { headers, signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    if (res.status !== 200) return failures.push(`${label} ${address}: ${res.status} ${text.slice(0, 200)}`);
    if (key === null) return null;
    const value = key ? JSON.parse(text)[key] : JSON.parse(text); // '' is a list that is the whole answer
    const rows = Array.isArray(value) ? value.length : value ? 1 : 0;
    return rows ? null : failures.push(`${label} ${address}: no ${key}`);
  };

  const assertion = sign({ email: OFFICE.email, name: OFFICE.name, role: 'management', access: Object.fromEntries(AREAS.map((k) => [k, 'full'])), exp: Date.now() + 45_000 });
  const res = await fetch(`${stack.url}/api/conts-sso`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assertion }) });
  const session = await res.json();
  if (res.status !== 200 || !session.token) throw new Error(`the reviewer cannot sign in: ${res.status} ${session.error ?? ''}`);
  const headers = { authorization: `Bearer ${session.token}`, ...(session.session_pass ? { 'x-session-pass': session.session_pass } : {}) };

  for (const [screen, list] of Object.entries(SCREENS)) {
    for (const [address, key] of list) await check(screen, address.replaceAll('{today}', today).replaceAll('{year}', today.slice(0, 4)), key, headers);
  }
  for (const [name, who] of Object.entries({ office: OFFICE, cleaner: CLEANER, technician: TECHNICIAN })) {
    for (const [address, key] of CLAIMS[name]) {
      await check(`claims (${name})`, `/api/claims-forward${address}`, key, { 'x-conts-staff': sign({ aud: 'claims', userId: who.id, email: who.email, exp: Date.now() + 45_000 }) });
    }
  }
  // What the reviewer's buttons send here, for units and a repair other than the first: a utility bill sent for
  // payment, a purchase receipt, and one month's owners recorded and paid. (Locking and finalising the statements are
  // the app's own steps; the engine has no part in them.)
  const staff = (who) => ({ 'x-conts-staff': sign({ aud: 'claims', userId: who.id, email: who.email, exp: Date.now() + 45_000 }) });
  const send = async (label, address, auth, body) => {
    calls++;
    const res = await fetch(`${stack.url}/api${address}`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    failures.push(`${label} ${address}: ${res.status} ${text.slice(0, 300)}`);
    return null;
  };
  // Last month, and never before the first month owners are recorded here.
  const before = new Date(Date.parse(`${today.slice(0, 7)}-01`) - 864e5).toISOString().slice(0, 7);
  const month = before < '2026-11' ? '2026-11' : before;
  await send('utility bill', '/claims-forward/utility-bills/payment-request', staff(OFFICE),
    { provider: 'Indah Water', scanBatchId: 'rehearsal-1', bills: [{ unitId: 'rv-unit-2', kind: 'sewerage', billMonth: month, accountNo: '', amountSen: 1800 }] });
  await send('repair receipt', '/claims-forward/receipts', staff(TECHNICIAN), {
    id: 'rehearsal-receipt-1', amountSen: 1500, lines: [{ maintenanceIssueId: 'rv-repair-2', amountSen: 1500 }],
    files: [{ name: 'receipt.png', mime: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmW9gAAAABJRU5ErkJggg==' }],
  });
  const lines = [['PS', 'rv-unit-2', 124200], ['LT', 'rv-unit-4', 180000]]
    .map(([kind, unitId, payoutSen], i) => ({ kind, unitId, statementId: `rehearsal-statement-${i + 1}`, payoutSen, o2: [] }));
  const recorded = await send('record owners', '/claims-forward/owner-ledger/month', staff(OFFICE),
    { month, lines, waitingStatements: [], waitingUnits: [] });
  for (const k of recorded?.kinds ?? []) if (['PS', 'LT'].includes(k.kind) && k.state !== 'recorded') failures.push(`record owners ${k.ref}: ${k.state} ${k.message ?? ''}`);
  const paid = await send('pay owners', '/scm/payment-vouchers/owners', headers,
    { month, paidOn: today, units: lines.map((l) => ({ kind: l.kind, unitId: l.unitId, statementId: l.statementId, amountSen: l.payoutSen })) });
  for (const v of paid?.vouchers ?? []) if (!v.posted) failures.push(`pay owners ${v.ref}: not posted. ${v.problem ?? ''}`);
  if (paid && paid.vouchers.length !== 2) failures.push(`pay owners: ${paid.vouchers.length} vouchers, not 2`);
  // What the review copy of the app reads back for its Unit report: both units, each with its voucher.
  const books = await send('owed after paying', '/claims-forward/owner-ledger/month', staff(OFFICE),
    { month, lines, waitingStatements: [], waitingUnits: [], check: true, owed: true });
  const settled = (books?.owed ?? []).filter((u) => u.paidBy?.posted && lines.some((l) => l.unitId === u.unitId && l.payoutSen === u.sen)).length;
  if (books && settled !== lines.length) failures.push(`owed after paying: ${settled} of ${lines.length} units show their voucher`);

  walked = await menuHidden(FRONTEND, stack.url, headers, Object.keys(SCREENS));
  walked.push(...await walkScreens({ dist: path.join(FRONTEND, 'dist'), engineUrl: stack.url, session, chromeBin, outDir: process.env.WALK_OUT || null }));
} finally {
  await stack.stop();
}
for (const f of [...failures, ...walked]) console.log(`FAIL ${f}`);
console.log(`${calls - failures.length} of ${calls} calls answered with rows, over ${Object.keys(SCREENS).length} screens, the claims entries and the rehearsal.`);
console.log(`Phone walk: ${walked.length} problem(s).`);
process.exit(failures.length || walked.length ? 1 : 0);
