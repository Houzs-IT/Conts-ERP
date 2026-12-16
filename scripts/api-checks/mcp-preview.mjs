// The AI Connector's dry run (functions/_lib/mcpPreview.ts) against real routes on a throwaway database
// (scripts/dev-pglite.mjs: every migration and the demo data), through the same in-process dispatch the connector and
// the approvals page use, as a signed-in person. Pinned: a dry run lists what the route writes and keeps nothing; the
// same work twice gives the same key; the approved run commits only with the key the person saw, and a wrong key
// keeps nothing; the route's own refusal stands; a call outside (fetch) or to any binding but the transaction is
// refused and the run kept nothing; a route that deletes rows shows it. Synthetic data only (ZZTEST).
//
// Run: node scripts/api-checks/mcp-preview.mjs           (PORT defaults to 55481)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postgres from 'postgres';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55481);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });

const tmp = mkdtempSync(join(tmpdir(), 'mcp-preview-'));
const entry = join(tmp, 'entry.ts');
writeFileSync(entry, [
  `export { dispatchRequest } from ${JSON.stringify(join(root, 'functions/_lib/mcpDispatch.ts'))};`,
  `export { dryRun, planKey, planDeletes, PREVIEW_OUTSIDE } from ${JSON.stringify(join(root, 'functions/_lib/mcpPreview.ts'))};`,
  `export { signSession } from ${JSON.stringify(join(root, 'functions/_lib/auth.ts'))};`,
].join('\n'));
const out = await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error', absWorkingDir: root });
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);

const SECRET = 'zztest-preview-secret';
const env = { HYPERDRIVE: { connectionString: url }, SESSION_SECRET: SECRET, MEDIA: { get: async () => null, put: async () => {} } };
const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } });

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` :: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };

const person = async (role) => {
  const [u] = await sql`select id, email, full_name from users where role = ${role} and is_active = 1 order by id limit 1`;
  if (!u) throw new Error(`no ${role} in the demo data`);
  return `tc_session=${await M.signSession(SECRET, { userId: u.id, email: u.email, role, fullName: u.full_name }, 1, 1)}`;
};
const boss = await person('management');
const origin = 'http://localhost';
const as = (cookie, method, path, body, key = `zztest-${crypto.randomUUID()}`) => (e) => M.dispatchRequest(new Request(origin + path, {
  method, headers: { cookie, accept: 'application/json', 'content-type': 'application/json', origin, 'idempotency-key': key },
  body: body === undefined ? undefined : JSON.stringify(body),
}), e, () => {});

const HOLIDAY = { date: '2031-03-17', name: 'ZZTEST preview holiday', state: null, staffDayOff: false };
const holidays = async () => (await sql`select count(*)::int as n from public_holidays where name = ${HOLIDAY.name}`)[0].n;
const trail = async () => (await sql`select count(*)::int as n from audit_log where action = 'holiday.add'`)[0].n;

// 1. A dry run of a real route: what it writes, and nothing kept.
const trailBefore = await trail();
const a = await M.dryRun(env, as(boss, 'POST', '/api/holidays', HOLIDAY));
check('the dry run answers the route\'s own answer and what it writes', a.ok && a.status === 201 && a.changes.some(c => c.table === 'public_holidays' && c.action === 'public_holidays.insert' && c.after?.name === HOLIDAY.name), a);
check('it keeps nothing: no holiday, no trail row', (await holidays()) === 0 && (await trail()) === trailBefore);
check('the ERP\'s own bookkeeping is not listed', a.ok && !a.changes.some(c => ['audit_log', 'idempotency_keys', 'user_sessions'].includes(c.table)), a.ok && a.changes.map(c => c.table));

// 2. The same work twice: the same key (new ids and stamped times are placeholders).
const b = await M.dryRun(env, as(boss, 'POST', '/api/holidays', HOLIDAY));
const key = a.ok && await M.planKey(a.changes);
check('the same work twice gives the same key', b.ok && key === await M.planKey(b.changes));

// 3. The approved run: a wrong key keeps nothing; the right key commits, once.
const wrong = await M.dryRun(env, as(boss, 'POST', '/api/holidays', HOLIDAY), '0'.repeat(64));
check('a run whose plan is not the approved one is rolled back', wrong.ok && wrong.committed === false && (await holidays()) === 0, wrong);
const done = await M.dryRun(env, as(boss, 'POST', '/api/holidays', HOLIDAY, 'zztest-approve-1'), key);
check('the run with the approved key commits', done.ok && done.committed === true && (await holidays()) === 1 && (await trail()) === trailBefore + 1, done);
const twice = await M.dryRun(env, as(boss, 'POST', '/api/holidays', HOLIDAY));
check('afterwards the route refuses the same holiday again (409), and the preview says so', !twice.ok && twice.status === 409, twice);

// 4. The route's own refusal stands, as the person.
const field = await person('housekeeper');
const no = await M.dryRun(env, as(field, 'POST', '/api/holidays', { ...HOLIDAY, date: '2031-03-18' }));
check('a person without the access is refused by the route itself', !no.ok && no.status === 403, no);

// 5. Nothing leaves: fetch and every binding but the transaction refuse, and the run keeps nothing.
let reached = false;
const viaFetch = await M.dryRun(env, async (e) => {
  await M.dispatchRequest(new Request(origin + '/api/holidays', { method: 'POST', headers: { cookie: boss, 'content-type': 'application/json', origin, 'idempotency-key': 'zztest-f' }, body: JSON.stringify({ ...HOLIDAY, date: '2031-03-19' }) }), e, () => {});
  try { await fetch('http://127.0.0.1:9/zztest'); reached = true; } catch { /* refused, as a route would see it */ }
  return new Response('{}', { status: 200 });
});
check('a call outside during a dry run is refused before it goes out, and the preview is refused', !reached && !viaFetch.ok && viaFetch.message === M.PREVIEW_OUTSIDE, viaFetch);
check('and what the run wrote before it was not kept', (await sql`select count(*)::int as n from public_holidays where holiday_date = '2031-03-19'`)[0].n === 0);
check('fetch outside a dry run goes on as before (only a dry run\'s own calls refuse)', await globalThis.fetch('http://127.0.0.1:9/zztest').then(() => true, e => !/dry run/.test(String(e?.message))));
const viaBinding = await M.dryRun(env, async (e) => { await e.MEDIA.get('zztest'); return new Response('{}'); });
check('a file store (or any binding) during a dry run is refused', !viaBinding.ok && viaBinding.message === M.PREVIEW_OUTSIDE, viaBinding);
const viaPool = await M.dryRun(env, async (e) => { void e.HYPERDRIVE.connectionString; return new Response('{}'); });
check('so is a connection of its own (it would escape the rollback)', !viaPool.ok && viaPool.message === M.PREVIEW_OUTSIDE, viaPool);

// 6. A delete is seen (the connector never runs one).
const del = await M.dryRun(env, async (e) => {
  await e.TX.unsafe(`delete from public_holidays where name = $1`, [HOLIDAY.name]);
  return new Response('{}', { status: 200 });
});
check('a run that deletes a row shows it, and the plan is refused as a delete', del.ok && M.planDeletes(del.changes), del);
check('and the row is still there', (await holidays()) === 1);

await sql`delete from public_holidays where name = ${HOLIDAY.name}`;
await sql.end();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
