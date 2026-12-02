// The bank list kept on Owners > Banks (migration 0420; chew, 2 Dec 2026): the banks API on a throwaway database
// (scripts/dev-pglite.mjs: every migration and the demo data), calling the handlers directly, so no server is needed.
// Pinned: the nine banks the screens offered are seeded in their order; only people who may change owners' payout
// details change the list; a code is kept in capitals and is on the list once, and so is a name; a bank is renamed or
// hidden, never given another code; each bank says how many owners and other accounts are paid through it, however
// the code was typed on them.
//
// Run: node scripts/api-checks/banks.mjs            (PORT defaults to 55483)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postgres from 'postgres';

process.env.SESSION_SECRET ??= 'smoke-test-secret-not-real-0123456789';
const { cookieFor, check, done } = await import('./harness.mjs');

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55483);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });

const entry = ['list:api/banks/index.ts', 'one:api/banks/[code].ts', 'owner:api/owners/[id].ts']
  .map(e => { const [name, path] = e.split(':'); return `export * as ${name} from './functions/${path}';`; }).join('\n');
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'banks-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
const env = { HYPERDRIVE: { connectionString: url }, SESSION_SECRET: process.env.SESSION_SECRET };
const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } });

/** One handler call as a signed-in role: { status, json, text }. */
async function call(mod, method, path, { params = {}, body, role = 'management' } = {}) {
  const request = new Request('http://local.test' + path, { method, headers: { cookie: cookieFor(role), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const handler = mod[`onRequest${method[0]}${method.slice(1).toLowerCase()}`];
  const res = await handler({ request, env, params, data: {}, waitUntil() {}, next() {} });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const list = (role) => call(M.list, 'GET', '/api/banks', { role });
const add = (body, role) => call(M.list, 'POST', '/api/banks', { body, role });
const patch = (code, body, role) => call(M.one, 'PATCH', `/api/banks/${code}`, { params: { code }, body, role });
const tag = Date.now().toString(36).toUpperCase();
const CODE = `T${tag}`.slice(0, 11), NAME = `Test Bank ${tag}`;

/* ---------- the list ---------- */
const unmirrored = await sql`select c.column_name from information_schema.columns c where c.table_schema = 'pos' and c.table_name = 'banks'
  and not exists (select 1 from information_schema.columns d where d.table_schema = 'demo_pos' and d.table_name = 'banks' and d.column_name = c.column_name)`;
const [cols] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'pos' and table_name = 'banks'`;
check('demo mode: demo_pos mirrors the table, every column (0420 runs demo.sync)', cols?.n === 6 && unmirrored.length === 0, unmirrored.map(c => c.column_name).join(', '));
let r = await list();
check('list: the nine banks the screens offered, in their order', r.status === 200 && r.json?.ready === true
  && r.json.data.slice(0, 9).map(b => b.code).join() === 'MBBE,PBBB,CIBB,RHBB,HLBB,AMBB,BIMB,UOVB,OCBC', r.text);
check('list: each bank says how many accounts use it', r.json?.data?.every(b => Number.isInteger(b.inUse)), r.text);
check('list: management may change it', r.json?.mayEdit === true, r.text);
// Whoever may change an owner's payout details may change the list, and nobody else (an owner that does not exist:
// a role let through is told "not found", one that is not gets 403).
for (const role of ['finance_admin', 'operations_manager', 'operations_staff']) {
  const [x, payout] = [await list(role), await call(M.owner, 'PATCH', '/api/owners/no-such-owner', { params: { id: 'no-such-owner' }, body: { bankName: 'MBBE' }, role })];
  check(`list: ${role} reads it, and may change it exactly when they may change payout details`,
    x.status === 200 && typeof x.json?.mayEdit === 'boolean' && x.json.mayEdit === (payout.status !== 403), `${x.status} mayEdit ${x.json?.mayEdit} vs payout ${payout.status}`);
}

/* ---------- adding ---------- */
check('add: only people who may change payout details may', (await add({ code: CODE, name: NAME }, 'operations_staff')).status === 403);
r = await add({ code: 'M', name: NAME });
check('add: a one-letter code is refused', r.status === 422 && !!r.json?.error?.fields?.code, r.text);
r = await add({ code: CODE, name: '  ' });
check('add: a bank needs a name', r.status === 422 && !!r.json?.error?.fields?.name, r.text);
r = await add({ code: ` ${CODE.toLowerCase()} `, name: NAME });
check('add: a new bank is kept with its code in capitals', r.status === 201 && r.json?.code === CODE, r.text);
r = await add({ code: CODE, name: `${NAME} again` });
check('add: the same code again is refused', r.status === 409 && !!r.json?.error?.fields?.code, r.text);
r = await add({ code: `U${tag}`.slice(0, 11), name: NAME.toUpperCase() });
check('add: the same name under another code is refused', r.status === 409 && !!r.json?.error?.fields?.name, r.text);
r = await list();
check('add: a new bank is listed last and shown', r.json?.data?.at(-1)?.code === CODE && r.json.data.at(-1).isActive === true, r.text);

/* ---------- renaming and hiding ---------- */
check('rename: only people who may change payout details may', (await patch(CODE, { name: `${NAME} Berhad` }, 'operations_staff')).status === 403);
check('rename: another bank\'s name is refused', (await patch(CODE, { name: 'maybank' })).status === 409);
check('rename: a new name is kept', (await patch(CODE, { name: `${NAME} Berhad` })).status === 200);
check('hide: a bank can be hidden', (await patch(CODE, { isActive: false })).status === 200);
r = await list();
let mine = r.json?.data?.find(b => b.code === CODE);
check('hide: it stays on the list, hidden, under its new name', mine?.isActive === false && mine?.name === `${NAME} Berhad`, r.text);
check('show: and shown again', (await patch(CODE, { isActive: true })).status === 200 && (await list()).json?.data?.find(b => b.code === CODE)?.isActive === true);
check('rename: a bank not on the list is not found', (await patch('ZZNOTABANK', { name: 'X' })).status === 404);

/* ---------- in use ---------- */
const now = new Date().toISOString(), ownerId = `t-own-${tag.toLowerCase()}`;
await sql`insert into owners ${sql({ id: ownerId, display_name: `Owner ${tag}`, email: `${ownerId}@example.com`, bank_name: ` ${CODE.toLowerCase()}`, created_at: now, updated_at: now })}`;
await sql`insert into owner_bank_accounts ${sql({ id: `t-acc-${tag.toLowerCase()}`, owner_id: ownerId, label: null, bank_name: CODE, account_number: '5140123456', account_holder: `Owner ${tag}`, account_last4: '3456', created_at: now, updated_at: now })}`;
mine = (await list()).json?.data?.find(b => b.code === CODE);
check('in use: the owner and the other account are both counted, however the code was typed', mine?.inUse === 2, JSON.stringify(mine));

await sql.end({ timeout: 5 });
done();
