// A unit's cleaning price from a day that has begun (chew, 8 Dec 2026: "Effective from" may be in the past, so the
// cleans already charged from that day take the new price; VINCE's RM 100.00 on D-15-05 left its November charges at
// RM 110.00). PUT /api/housekeeping/unit-prices on a throwaway database (scripts/dev-pglite.mjs: every migration and the
// demo data), called as the server calls it. Pinned:
//   - a preview (dryRun) lists what changes, what a final month keeps, the locked month in the way and the unit's own
//     price it replaces, and writes nothing;
//   - saving while a month that would change has Cleaning locked is refused with nothing changed;
//   - once unlocked, the charges and their jobs from that day take the new price (the clean's own day), each with a line
//     in its history; the cleaner's pay, a final month's charge, an imported clean, another clean type, a clean before
//     the day and one paid by The Conts stay as they are; the unit's own price dated after the day (up to today) gives
//     way and one still to come stays;
//   - a day still to come and no day work as before (nothing already charged changes); a maintenance item cannot take a
//     day that has begun;
//   - someone who sets prices without the Cleaner pay grant changes the charges only: every stored pay stays.
//
// Run: node scripts/api-checks/clean-reprice.mjs           (PORT defaults to 55483)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postgres from 'postgres';
import { cookieFor } from './harness.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55483);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');

const out = await build({ entryPoints: [join(root, 'functions/api/housekeeping/unit-prices.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'clean-reprice-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
const env = { HYPERDRIVE: { connectionString: url }, SESSION_SECRET: process.env.SESSION_SECRET ?? 'smoke-test-secret-not-real-0123456789' };
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });
const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } });

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` :: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };
const put = async (body, role = 'management') => {
  const request = new Request('http://local/api/housekeeping/unit-prices', { method: 'PUT', headers: { cookie: cookieFor(role), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await M.onRequestPut({ request, env, params: {} });
  return { status: res.status, body: await res.json() };
};

// Days on the Malaysian calendar, from today: M1 two months back (made final), M2 last month (Cleaning locked), M3 now.
const day = (offsetMonths, d) => { const t = new Date(Date.now() + 8 * 3600e3); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + offsetMonths); return `${t.toISOString().slice(0, 7)}-${String(d).padStart(2, '0')}`; };
const STAFF = '11111111-1111-4111-8111-000000000004'; // operations_staff in harness.mjs
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const later = new Date(Date.now() + 8 * 3600e3 + 20 * 864e5).toISOString().slice(0, 10);
const M1 = day(-2, 1).slice(0, 7), M2 = day(-1, 1).slice(0, 7), M3 = today.slice(0, 7);
const from = `${M1}-10`;

const [unit] = await sql`select u.id, u.owner_id from units u where u.parent_unit_id is null and u.owner_id is not null order by u.id limit 1`;
const [item] = await sql`select id from service_items where domain = 'cleaning' and clean_kind = 'turnover' and active = 1 limit 1`;
const [maint] = await sql`select id from service_items where domain = 'maintenance' and active = 1 limit 1`;
check('a demo unit with an owner and a Basic clean item', !!unit && !!item, { unit, item });

// The unit's Basic clean at RM 110.00 from the start (no day, as VINCE saved it), then its own RM 120.00 from the 15th of
// last month (in force) and RM 130.00 from a day still to come.
let r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 11000, internalCost: 8500 });
check('no day: saved as before', r.status === 200 && r.body.ok === true, r);
await sql`insert into unit_service_prices (unit_id, item_id, effective_from, owner_price, internal_cost, updated_at, updated_by) values (${unit.id}, ${item.id}, ${`${M2}-15`}, 12000, 8500, now()::text, null)`;
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 13000, internalCost: 8500, effectiveFrom: later });
check('a day still to come: scheduled as before', r.status === 200 && r.body.ok === true, r);

const mk = async (id, d, kind, amount, { deduct = d.slice(0, 7), task = true, chargeTo = 'owner' } = {}) => {
  if (task) {
    await sql`insert into tasks (id, unit_id, kind, state, title, scheduled_for, completed_at, requires_photo, created_at, updated_at, amount, cleaner_pay)
      values (${id}, ${unit.id}, ${kind}, 'resolved', 'Check clean', ${`${d}T11:00:00+08:00`}, ${`${d}T15:00:00+08:00`}, 0, now(), now(), ${amount}, 8500)`;
  }
  await sql`insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, deduct_month, charge_to, created_at)
    values (${`e-${id}`}, ${unit.id}, ${task ? id : null}, 'cleaning', ${kind === 'deep_clean' ? 'Deep clean' : 'Basic clean'}, ${amount}, 'MYR', ${d}, ${deduct}, ${chargeTo}, now()::text)`;
};
await mk('chk-before', `${M1}-05`, 'turnover', 11000);
await mk('chk-final', `${M1}-12`, 'turnover', 11000);
await mk('chk-m2a', `${M2}-03`, 'turnover', 11000);
await mk('chk-m2b', `${M2}-20`, 'turnover', 11000);
await mk('chk-right', `${M2}-21`, 'turnover', 10000);
await sql`update tasks set amount = 11000 where id = 'chk-right'`;
await mk('chk-deep', `${M2}-22`, 'deep_clean', 13800);
await mk('chk-wb', `${M2}-23`, 'turnover', 11000, { task: false });
await mk('chk-conts', `${M2}-24`, 'turnover', 11000, { chargeTo: 'the_conts' });
await mk('chk-now', today, 'turnover', 11000);
// M1 final for the owner, M2's Cleaning locked (after the charges, so the expenses trigger leaves them in their months).
const stamp = new Date().toISOString();
const lastDay = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
await sql`insert into owner_statements (id, owner_id, period_start, period_end, state, generated_at, finalised_at, created_at) values ('chk-final-st', ${unit.owner_id}, ${`${M1}-01`}, ${lastDay(M1)}, 'finalised', ${stamp}, ${stamp}, ${stamp})`;
await sql`insert into owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) values ('chk-lock', ${M2}, ${unit.id}, 'cleaning', '{}'::jsonb, 'check', 'Check', ${stamp})`;

const amounts = async () => Object.fromEntries((await sql`select id, amount from expenses where id like 'e-chk-%'`).map(x => [x.id.slice(2), Number(x.amount)]));
const jobs = async () => Object.fromEntries((await sql`select id, amount, cleaner_pay from tasks where id like 'chk-%'`).map(x => [x.id, [Number(x.amount), Number(x.cleaner_pay)]]));
const rows = async () => (await sql`select effective_from, owner_price from unit_service_prices where unit_id = ${unit.id} and item_id = ${item.id} order by effective_from`).map(x => `${x.effective_from}:${x.owner_price}`);
const before = { amounts: await amounts(), jobs: await jobs(), rows: await rows() };
check('set up: three own prices', before.rows.length === 3, before.rows);

// The preview: nothing written.
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500, effectiveFrom: from, dryRun: true });
const ids = list => (list ?? []).map(l => l.taskId).sort();
check('preview answers', r.status === 200 && r.body.dryRun === true, r);
check('preview: the cleans from the day change, by their own day', JSON.stringify(ids(r.body.change)) === JSON.stringify(['chk-m2a', 'chk-m2b', 'chk-now']), r.body.change);
check('preview: RM 110.00 to RM 100.00 each', (r.body.change ?? []).every(l => l.was === 11000 && l.now === 10000), r.body.change);
check('preview: the final month keeps its charge', JSON.stringify(ids(r.body.final)) === '["chk-final"]', r.body.final);
check('preview: the locked month is named', JSON.stringify(r.body.locked) === JSON.stringify([M2]), r.body.locked);
check('preview: the job already at the price is set to it', JSON.stringify(r.body.jobsOnly) === '[{"taskId":"chk-right","now":10000}]', r.body.jobsOnly);
check('preview: the own price it replaces', JSON.stringify(r.body.replaces) === JSON.stringify([`${M2}-15`]), r.body.replaces);
check('preview: nothing written', JSON.stringify({ amounts: await amounts(), jobs: await jobs(), rows: await rows() }) === JSON.stringify(before));

// Saving with the lock: refused, nothing written.
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500, effectiveFrom: from });
check('a locked month refuses the save', r.status === 409 && r.body.error?.code === 'LOCKED' && /Unlock it first/.test(r.body.error.message) && /Nothing was changed/.test(r.body.error.message), r);
check('refused: nothing written', JSON.stringify({ amounts: await amounts(), jobs: await jobs(), rows: await rows() }) === JSON.stringify(before));

// Unlocked: saved.
await sql`delete from owner_report_locks where id = 'chk-lock'`;
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500, effectiveFrom: from });
check('unlocked: saved', r.status === 200 && r.body.ok === true && r.body.change?.length === 3 && r.body.locked?.length === 0, r);
const a = await amounts(), j = await jobs();
check('the three charges are RM 100.00', a['chk-m2a'] === 10000 && a['chk-m2b'] === 10000 && a['chk-now'] === 10000, a);
check('their jobs are RM 100.00, the cleaner\'s pay unchanged', ['chk-m2a', 'chk-m2b', 'chk-now', 'chk-right'].every(id => j[id][0] === 10000 && j[id][1] === 8500), j);
check('kept: the final month, the clean before the day, the deep clean, the imported clean and the one The Conts pays',
  a['chk-final'] === 11000 && a['chk-before'] === 11000 && a['chk-deep'] === 13800 && a['chk-wb'] === 11000 && a['chk-conts'] === 11000 && j['chk-final'][0] === 11000, a);
check('own prices: from the start, from the day, and the one to come; the one between gave way',
  JSON.stringify(await rows()) === JSON.stringify([`2000-01-01:11000`, `${from}:10000`, `${later}:13000`]), await rows());
const lines = await sql`select entity_id, action, after_state from audit_log where (entity_id like 'e-chk-%' and action = 'expense.update') or (entity_id = ${unit.id} and action = 'cleaning.unit_price') order by occurred_at`;
const charges = lines.filter(l => l.action === 'expense.update');
check('a history line on each changed charge', charges.length === 3 && charges.every(l => /cleaning price from/.test(String(l.after_state))), lines);
const priceLine = lines.filter(l => l.action === 'cleaning.unit_price').at(-1);
check('the price line says the day and how many changed', /"effectiveFrom":"[^"]+"/.test(String(priceLine?.after_state)) && /"repriced":3/.test(String(priceLine?.after_state)), priceLine);

// Saved again the same: nothing left to change.
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500, effectiveFrom: from, dryRun: true });
check('the same again: nothing to change', r.status === 200 && r.body.change?.length === 0, r.body);

// Refusals.
if (maint) {
  r = await put({ unitId: unit.id, itemId: maint.id, externalCharge: 5000, effectiveFrom: today });
  check('a maintenance item cannot take a day that has begun', r.status === 422, r);
}
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, effectiveFrom: '2000-01-01' });
check('a day from the start is refused', r.status === 422, r);
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10000, effectiveFrom: from }, 'finance_admin');
check('finance cannot set cleaning prices', r.status === 403, r);

// Someone who sets cleaning prices without the Cleaner pay grant: the charges change, each stored pay stays.
await sql`insert into users (id, email, full_name, password_hash, role, is_active, created_at, updated_at) values (${STAFF}, 'zz-staff@zztest.invalid', 'Check Staff', 'x', 'operations_staff', 1, ${stamp}, ${stamp}) on conflict (id) do nothing`;
await sql`insert into access_rules (scope, scope_id, area, level) values
  ('user', ${STAFF}, 'cleaning', 'full'), ('user', ${STAFF}, 'cleaningPrices', 'edit'), ('user', ${STAFF}, 'cleaningPay', 'none')
  on conflict (scope, scope_id, area) do update set level = excluded.level`;
const pays = async () => (await sql`select effective_from, owner_price, internal_cost from unit_service_prices where unit_id = ${unit.id} and item_id = ${item.id} order by effective_from`).map(x => `${x.effective_from}:${x.owner_price}:${x.internal_cost}`);
await sql`update unit_service_prices set internal_cost = 9100 where unit_id = ${unit.id} and item_id = ${item.id} and effective_from = ${from}`;
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10500, internalCost: 0 }, 'operations_staff');
check('without the pay grant, no day: every row up to today keeps its own pay',
  r.status === 200 && JSON.stringify(await pays()) === JSON.stringify(['2000-01-01:10500:8500', `${from}:10500:9100`, `${later}:13000:8500`]), { r, rows: await pays() });
r = await put({ unitId: unit.id, kind: 'turnover', externalCharge: 10600, internalCost: 0, effectiveFrom: `${M1}-09` }, 'operations_staff');
check('without the pay grant, a day that has begun: later rows keep their own pay',
  r.status === 200 && JSON.stringify(await pays()) === JSON.stringify(['2000-01-01:10500:8500', `${M1}-09:10600:8500`, `${from}:10600:9100`, `${later}:13000:8500`]), { r, rows: await pays() });
const cancel = async role => (await M.onRequestDelete({ request: new Request(`http://local/api/housekeeping/unit-prices?unitId=${unit.id}&itemId=${item.id}&effectiveFrom=${later}`, { method: 'DELETE', headers: { cookie: cookieFor(role) } }), env, params: {} })).status;
check('without the pay grant, a scheduled price that changes the pay is not cancelled', (await cancel('operations_staff')) === 403 && (await pays()).length === 4);
check('management cancels it', (await cancel('management')) === 200 && (await pays()).length === 3);

await sql.end({ timeout: 1 });
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
