// One finished clean is charged to its unit once, even when two callers charge it at the same moment (Finish, "Charge N
// cleaning jobs" and the overdue bulk close all call chargeClean; migration 0468). On a throwaway database
// (scripts/dev-pglite.mjs: every migration and the demo data), chargeClean called as the server calls it. Pinned:
//   - two chargeClean calls at once for one job leave one cleaning charge, and only one call says it created it;
//   - a second cleaning charge on the same job is refused by the database;
//   - a cleaning charge with no job, and another category on a charged job, are still allowed.
//
// Run: node scripts/api-checks/clean-charge-once.mjs           (PORT defaults to 55484)
import { spawn } from 'node:child_process';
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

const out = await build({ entryPoints: [join(root, 'functions/_lib/cleaning.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'clean-charge-once-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
const env = { HYPERDRIVE: { connectionString: url }, SESSION_SECRET: 'smoke-test-secret-not-real-0123456789' };
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });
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

await sql.end({ timeout: 5 });
console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
