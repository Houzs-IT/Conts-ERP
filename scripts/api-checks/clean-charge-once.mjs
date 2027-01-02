// One finished clean is charged to its unit once, even when two callers charge it at the same moment (Finish, "Charge N
// cleaning jobs" and the overdue bulk close all call chargeClean; migration 0468). On a throwaway database
// (scripts/dev-pglite.mjs: every migration and the demo data), chargeClean called as the server calls it. Pinned:
//   - two chargeClean calls at once for one job leave one cleaning charge, and only one call says it created it;
//   - a second cleaning charge on the same job is refused by the database;
//   - a cleaning charge with no job, and another category on a charged job, are still allowed;
//   - a connection dropped while the charge is being saved (before the database gets it, or after it saved it but before
//     the answer) still ends in one charge with one history line, whether it drops once or twice;
//   - so does one whose first try is saved only after the second has looked, and one saved by the last try;
//   - one that keeps dropping, and a real refusal, still end as not charged, with the failure on record.
//
// Run: node scripts/api-checks/clean-charge-once.mjs           (PORT defaults to 55484)
import { spawn } from 'node:child_process';
import net from 'node:net';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postgres from 'postgres';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55484);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');

const out = await build({ stdin: { contents: "export * from './functions/_lib/cleaning'; export { withRequestDb, runAsActor } from './functions/_lib/db';", resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'clean-charge-once-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
const env = { HYPERDRIVE: { connectionString: url }, SESSION_SECRET: 'smoke-test-secret-not-real-0123456789' };
process.on('exit', () => db.kill());
// postgres.js writes the ROLLBACK of a transaction whose line has just been cut to a socket that is gone, and throws it
// where nobody can catch it. A Worker logs that and goes on; so does this check.
process.on('uncaughtException', e => { if (/reading 'write'/.test(e.message) && /nextWrite/.test(e.stack)) return;  console.error(e); process.exit(1); });
const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, onnotice: () => {}, connection: { search_path: 'pos' } });

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` :: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const [unit] = await sql`select u.id from units u where u.parent_unit_id is null and u.owner_id is not null order by u.id limit 1`;
const [user] = await sql`select id, full_name from users where is_active = 1 order by id limit 1`;
check('a demo unit with an owner and a user', !!unit && !!user, { unit, user });
const session = { userId: user.id, email: 'check@local', role: 'management', fullName: user.full_name, iat: 0 };

await sql`insert into tasks (id, unit_id, kind, state, title, scheduled_for, completed_at, requires_photo, created_at, updated_at, amount, cleaner_pay)
  values ('cco-job', ${unit.id}, 'turnover', 'resolved', 'Check clean', ${`${today}T11:00:00+08:00`}, ${`${today}T15:00:00+08:00`}, 0, now(), now(), 11000, 8500)`;
const task = { id: 'cco-job', unit_id: unit.id, kind: 'turnover', title: 'Check clean' };

const results = await Promise.all([M.chargeClean(env, session, task, today), M.chargeClean(env, session, task, today)]);
const rows = await sql`select id, amount, charge_to from expenses where task_id = 'cco-job' and category = 'cleaning'`;
check('two charges at once leave one cleaning charge', rows.length === 1, { rows, results });
check('only one call says it created the charge', results.filter(r => r.created).length === 1, results);
check('the other says it was already charged, at the same amount', results.some(r => !r.created && r.reason === 'already charged' && r.amount === 11000), results);

let refused = null;
try {
  await sql`insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, charge_to, created_at)
    values ('cco-dup', ${unit.id}, 'cco-job', 'cleaning', 'Basic clean', 11000, 'MYR', ${today}, 'owner', now()::text)`;
} catch (e) { refused = e.code; }
check('the database refuses a second cleaning charge on the job', refused === '23505', String(refused));

await sql`insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  values ('cco-other', ${unit.id}, 'cco-job', 'other', 'Check: not a clean', 500, 'MYR', ${today}, 'owner', now()::text)`;
await sql`insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  values ('cco-nojob-1', ${unit.id}, null, 'cleaning', 'Basic clean', 11000, 'MYR', ${today}, 'owner', now()::text),
         ('cco-nojob-2', ${unit.id}, null, 'cleaning', 'Basic clean', 11000, 'MYR', ${today}, 'owner', now()::text)`;
check('another category on the job and cleaning charges with no job are still allowed', true);

/* A dropped connection, on real sockets: a relay in front of the database that cuts the line around the INSERT of the
   charge. 'before': the database never gets it. 'after': it is saved, and the answer never arrives. Each call runs as the
   API runs it: one connection per request, every write stamped with who made it (functions/_lib/db.ts). */
let cuts = [], cutCount = 0, beforeInsert = null;
const relay = net.createServer(near => {
  const far = net.connect(PORT, '127.0.0.1');
  let inserting = false;
  let cutting = false;
  // PGlite answers a refused statement with "ready" twice, where Postgres says it once. The second would be taken as the
  // answer to the next question (an empty one), so it is left out.
  let after = '';
  const oneReady = d => {
    const keep = [];
    for (let i = 0; i + 5 <= d.length;) {
      const end = i + 1 + d.readInt32BE(i + 1), type = String.fromCharCode(d[i]);
      if (type === 'Z' && after === 'EZ') after = '';
      else { keep.push(d.subarray(i, end)); after = type === 'E' ? 'E' : type === 'Z' && after === 'E' ? 'EZ' : ''; }
      i = end;
    }
    return Buffer.concat(keep);
  };
  // A moment later, as a real line goes: the request has finished sending and is waiting for its answer.
  const cut = how => { cutting = true; cutCount++; setTimeout(() => { how === 'before' ? near.resetAndDestroy() : near.destroy(); far.destroy(); }, 30); };
  near.on('data', d => {
    if (cutting) return;
    if (beforeInsert && !cuts.length && /INSERT INTO expenses/.test(d.toString('latin1'))) {
      const first = beforeInsert; beforeInsert = null;
      near.pause();
      first().then(() => { far.write(d); near.resume(); }, e => { console.error(e); process.exit(1); });
      return;
    }
    if (!inserting && /INSERT INTO expenses/.test(d.toString('latin1')) && cuts.length) {
      if (cuts[0] === 'before') return cut(cuts.shift());
      inserting = true;
    }
    far.write(d);
  });
  far.on('data', d => {
    if (cutting) return;
    if (inserting && d.toString('latin1').includes('COMMIT\0')) return cut(cuts.shift());
    near.write(oneReady(d));
  });
  near.on('error', () => {}); far.on('error', () => {});
  near.on('close', () => far.destroy()); far.on('close', () => near.destroy());
});
await new Promise(done => relay.listen(0, '127.0.0.1', done));
const shaky = new URL(url);
shaky.port = String(relay.address().port);
const shakyEnv = { ...env, HYPERDRIVE: { connectionString: shaky.href } };
const chargeOverShakyLine = async (id, how, unitId = unit.id) => {
  await sql`insert into tasks (id, unit_id, kind, state, title, scheduled_for, completed_at, requires_photo, created_at, updated_at, amount, cleaner_pay)
    values (${id}, ${unit.id}, 'turnover', 'resolved', 'Check clean', ${`${day}T11:00:00+08:00`}, ${`${day}T15:00:00+08:00`}, 0, now(), now(), 11000, 8500)`;
  cuts = [...how]; cutCount = 0;
  const result = await M.withRequestDb(() => M.runAsActor({ id: user.id, label: user.full_name },
    () => M.chargeClean(shakyEnv, session, { ...task, id, unit_id: unitId }, day)), () => {});
  const rows = await sql`select id, amount from expenses where task_id = ${id}`;
  const [{ n }] = await sql`select count(*)::int as n from audit_log where action = 'expense.create' and entity_id = ${rows[0]?.id ?? 'none'}`;
  const [{ failed }] = await sql`select count(*)::int as failed from audit_log where action = 'expense.clean_charge_failed' and entity_id = ${id}`;
  return { result, rows, history: n, failed, cutCount };
};
// A day of its own: a cleaning cost with no job on the day (cco-nojob above) would stand in for these cleans.
const day = new Date(Date.now() + 8 * 3600e3 + 864e5).toISOString().slice(0, 10);

for (const [name, id, how] of [
  ['dropped before the charge was saved', 'cco-drop-before', ['before']],
  ['dropped after the charge was saved, before the answer', 'cco-drop-after', ['after']],
  ['dropped twice', 'cco-drop-twice', ['before', 'after']],
  ['dropped on all three tries, the last one saved', 'cco-drop-last', ['before', 'before', 'after']],
]) {
  const got = await chargeOverShakyLine(id, how);
  check(`${name}: the line was really cut`, got.cutCount === how.length, got);
  check(`${name}: one charge, at the job's amount`, got.rows.length === 1 && got.rows[0].amount === 11000, got);
  check(`${name}: reported as charged, with one history line and no failure`, got.result.created && got.result.amount === 11000 && got.history === 1 && got.failed === 0, got);
}
const down = await chargeOverShakyLine('cco-drop-always', Array(9).fill('before'));
check('a line that keeps dropping: three tries, nothing charged, and the failure is on record',
  down.cutCount === 3 && down.rows.length === 0 && !down.result.created && /Check the unit's costs before adding it by hand/.test(down.result.reason) && down.failed === 1, down);
cuts = [];
const later = await M.chargeClean(env, session, { ...task, id: 'cco-drop-always' }, day);
const [{ n: afterwards }] = await sql`select count(*)::int as n from expenses where task_id = 'cco-drop-always'`;
check('charging that clean again later ("Charge N cleaning jobs") makes its one charge', later.created && afterwards === 1, later);
/* The slow one: the line drops, the next try looks and finds nothing, and only then does the database finish saving the
   first. Its insert meets its own row. No actor here, so no transaction holds PGlite's one session meanwhile. */
await sql`insert into tasks (id, unit_id, kind, state, title, scheduled_for, completed_at, requires_photo, created_at, updated_at, amount, cleaner_pay)
  values ('cco-late', ${unit.id}, 'turnover', 'resolved', 'Check clean', ${`${day}T11:00:00+08:00`}, ${`${day}T15:00:00+08:00`}, 0, now(), now(), 11000, 8500)`;
const newId = crypto.randomUUID;
let chargeId = null, landed = 0;
Object.defineProperty(crypto, 'randomUUID', { configurable: true, writable: true, value: () => { const x = newId.call(crypto); chargeId ??= x; return x; } });
cuts = ['before'];
beforeInsert = async () => {
  await sql`insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, charge_to, created_at)
    values (${chargeId}, ${unit.id}, 'cco-late', 'cleaning', 'Basic clean', 11000, 'MYR', ${day}, 'owner', now()::text)`;
  landed++;
};
const late = await M.withRequestDb(() => M.chargeClean(shakyEnv, session, { ...task, id: 'cco-late' }, day), () => {});
Object.defineProperty(crypto, 'randomUUID', { configurable: true, writable: true, value: newId });
const lateRows = await sql`select id from expenses where task_id = 'cco-late'`;
check('a first try saved only after the second has looked: still one charge, reported as charged',
  landed === 1 && lateRows.length === 1 && late.created && late.amount === 11000, { late, lateRows, landed, chargeId });
beforeInsert = null;
const refusedByRule = await chargeOverShakyLine('cco-refused', [], 'no-such-unit');
check('a refusal that is not a dropped line is not tried again', refusedByRule.rows.length === 0 && refusedByRule.failed === 1 && refusedByRule.result.reason === 'the charge could not be saved', refusedByRule);
relay.close();

await sql.end({ timeout: 5 });
console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
