// Proves the review copy with the running engine: builds it into a scratch database on this machine, starts the engine
// over it, signs in as the reviewer the way the app does, and calls every phone screen's own list with its default
// filters. Each must answer 200 with at least one row.
//
//   SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/screens-check.mjs
//
// Needs: a local Postgres 16 it may create databases in, pg_dump (PG_DUMP), PostgREST on the PATH, and the engine's
// packages (npm ci in engine/backend). REVIEW_PORT moves the four ports it uses. It touches nothing hosted.
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildCopy, buildStructure, freshDatabase, isLoopback, open, REVIEW_LOGIN } from './lib.mjs';
import { ROOT, startStack } from './local-stack.mjs';
import { CLAIMS, SCREENS } from './screens.mjs';
import { OFFICE, CLEANER, TECHNICIAN } from '../lib/review-seed.mjs';

const scratch = process.env.SCRATCH_DATABASE_URL ?? '';
if (!isLoopback(scratch)) { console.error('SCRATCH_DATABASE_URL must be a Postgres server on this machine.'); process.exit(1); }
const port = Number(process.env.REVIEW_PORT) || 55691;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());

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
} finally {
  await stack.stop();
}
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`${calls - failures.length} of ${calls} calls answered with rows, over ${Object.keys(SCREENS).length} screens and the claims entries.`);
process.exit(failures.length ? 1 : 0);
