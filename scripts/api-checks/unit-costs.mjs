// A unit's costs, end to end (feat/unit-costs): every cost reaches a unit by its date, and the unit's Costs panel,
// its table, the owner page and the owner statement draft all read the same rows by the same month rule.
//   1. a cleaning job is finished -> one cleaning cost on the unit, dated today
//   2. a bill is added with a bill date in an earlier month -> it lands in that month, not this one
//   3. GET /api/expenses/breakdown (the unit's cards and table, and the owner page) shows each in its own month,
//      the cards total the table, and the owner statement draft of each month carries the same expense at the same amount
//   4. with DB_URL set: a clean imported as done without a cost is listed as uncharged, and
//      POST /api/expenses/clean-charges charges it dated the day it was finished
//   5. a bill without a date is refused; operations staff cannot charge cleans
//   6. with DB_URL set: a clean the owner workbook charged on its own day (a cleaning cost with no job) and closed the
//      next month is not listed and never charged again, by clean-charges or by finishing it late; a clean closed late
//      with no charge anywhere is still listed and charged (3 Dec 2026: 68 October cleans closed on 2 Nov); Cleaning >
//      Pay by unit (GET /api/housekeeping/pay `units`) counts these cleans in the month of their own day, not this one
//
// Run against a throwaway database (scripts/ci-api-db.mjs, or any local copy of it) and a local server:
//   npm run dev:os  (SESSION_SECRET=smoke-test-secret-not-real-0123456789), then
//   node scripts/api-checks/unit-costs.mjs                          (API only)
//   DB_URL=postgres://postgres@127.0.0.1:5432/ci node scripts/api-checks/unit-costs.mjs   (also step 4)
// STATEMENTS=lib (with DB_URL) builds the statement drafts with the generator's own code (functions/_lib/ownerStatement.ts
// loadInputs + computeMonth, what POST /api/statements/generate runs) instead of over HTTP: a PGlite stand-in serves one
// connection at a time, and generate's transaction needs a second one, so it waits forever there. CI uses HTTP.
// It adds a cleaning job, a bill and draft statements; it does not clean up, so use a database made for checks.
import postgres from 'postgres';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { call, check, done, cookieFor, receiptFor } from './harness.mjs';

const BASE = process.env.API_BASE ?? 'http://localhost:8788';
const DB_URL = process.env.DB_URL ?? '';
const VIA_LIB = process.env.STATEMENTS === 'lib' && !!DB_URL;
const numbered = sql => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
// One connection per query, one query at a time: a PGlite stand-in serves one connection at a time.
let queue = Promise.resolve();
const db = (text, ...values) => {
  const next = queue.then(async () => {
    const c = postgres(DB_URL, { max: 1, prepare: false, onnotice: () => {}, connection: { search_path: 'pos' },
      types: { number: { to: 20, from: [20, 1700], serialize: x => String(x), parse: x => Number(x) } } });
    try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
  });
  queue = next.catch(() => {});
  return next;
};

/** The owner's statement draft for a month: expense lines on the unit, as { expenseId, amount }. */
let S = null;
async function statementLines(month, ownerId, unitId) {
  if (!VIA_LIB) {
    const r = await call('POST', '/api/statements/generate', { period: month, ownerIds: [ownerId] });
    check(`${month}: owner statement draft generated`, r.status === 202, r.text);
    const sid = r.json?.statements?.find(x => x.ownerId === ownerId)?.id;
    const st = sid ? (await call('GET', `/api/statements/${sid}`)).json?.data : null;
    return (st?.lines ?? []).filter(l => l.type === 'expense' && l.unitId === unitId).map(l => ({ expenseId: l.expenseId, amount: Number(l.amount) }));
  }
  if (!S) {
    const { build } = await import('esbuild');
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const out = await build({ stdin: { contents: `export * from './functions/_lib/ownerStatement.ts'; export { monthEndExclusive } from './functions/_lib/revenue.ts';`, resolveDir: root, loader: 'ts' },
      bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
    const tmp = mkdtempSync(join(tmpdir(), 'unit-costs-'));
    writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
    S = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
  }
  const q = (sql, ...args) => db(numbered(sql), ...args);
  const [settings, inputs] = await Promise.all([S.statementSettings(q), S.loadInputs(q, `${month}-01`, S.monthEndExclusive(month), { ownerIds: [ownerId] })]);
  const months = S.computeMonth(month, inputs, settings, 'open').filter(S.hasActivity);
  check(`${month}: owner statement draft built (generator code)`, months.some(m => m.unitId === unitId));
  return months.filter(m => m.unitId === unitId).flatMap(m => m.lines).filter(l => l.type === 'expense').map(l => ({ expenseId: l.expenseId, amount: Number(l.amount) }));
}
const myt = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const shiftMonth = (ym, by) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + by, 1)); return d.toISOString().slice(0, 7); };
const today = myt(), thisMonth = today.slice(0, 7), lastMonth = shiftMonth(thisMonth, -1);
const sum = xs => xs.reduce((n, x) => n + x, 0);
const breakdown = async (month, q) => (await call('GET', `/api/expenses/breakdown?month=${month}&${q}`)).json;

/** The cards are a summary of the table: each owner-paid row adds to exactly one card and to "deducted". */
function reconciles(b, unitId) {
  const u = b.units.find(x => x.unitId === unitId);
  const items = b.items.filter(i => i.unitId === unitId);
  const owner = items.filter(i => i.chargeTo === 'owner'), others = items.filter(i => i.chargeTo !== 'owner');
  const by = g => sum(owner.filter(i => i.group === g).map(i => i.amount));
  const t = u.totals;
  return t.deducted === sum(owner.map(i => i.amount)) && t.notCharged === sum(others.map(i => i.amount))
    && t.cleaning === by('cleaning') && t.maintenance === by('maintenance') && t.utilities === by('utilities') && t.other === by('other');
}

/* ---------- a unit whose statement deducts its costs, with no final statement this month or last ---------- */
const units = (await call('GET', '/api/units?pageSize=200')).json?.data ?? [];
check('units listed', units.length > 0);
let unit = null, ownerId = null;
for (const u of units) {
  const b = await breakdown(thisMonth, `unitId=${encodeURIComponent(u.id)}`);
  if (!b?.units?.[0]?.deductsFromOwner) continue;
  // A probe bill of RM 0.00 tells whether either month is already final for this owner.
  const probe = await call('POST', '/api/expenses', { unitId: u.id, category: 'other', amount: 0, incurredOn: `${lastMonth}-02`, description: 'probe' });
  // Open: refused only for its missing receipt (422); a final month answers 409 first.
  if (probe.status === 409) continue;
  unit = u; break;
}
check('found a unit that deducts costs and is open last month', !!unit);
if (!unit) done();
ownerId = unit.ownerId;
const q = `unitId=${encodeURIComponent(unit.id)}`;
const before = { now: await breakdown(thisMonth, q), last: await breakdown(lastMonth, q) };

/* ---------- 1. finish a clean ---------- */
let r = await call('POST', '/api/housekeeping/tasks', { unitId: unit.id, kind: 'turnover', title: 'Unit costs check clean' });
check('cleaning job created', r.status === 201, r.text);
const taskId = r.json?.id;
const fd = new FormData();
fd.append('file', new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'proof.png');
const up = await fetch(`${BASE}/api/tasks/${taskId}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: fd });
check('proof photo added (or storage not set up)', up.status === 201 || up.status === 501, String(up.status));
r = await call('POST', `/api/tasks/${taskId}/complete`, { photoIds: [] });
check('clean finished and charged', r.status === 200 && r.json?.cost?.created === true && r.json.cost.amount > 0, r.text);
const cleanAmount = r.json?.cost?.amount ?? 0;
r = await call('POST', `/api/tasks/${taskId}/complete`, { photoIds: [] });
const nowB = await breakdown(thisMonth, q);
const clean = nowB.items.find(i => i.taskId === taskId);
check('the clean is one cost on the unit, dated today, from a cleaning job', !!clean && clean.incurredOn === today && clean.source === 'cleaning_job' && clean.kind === 'cleaning' && clean.amount === cleanAmount,
  JSON.stringify(clean));
check('finishing it twice does not charge twice', nowB.items.filter(i => i.taskId === taskId).length === 1);
check('Cleaning fees card went up by exactly the clean', nowB.units[0].totals.cleaning === before.now.units[0].totals.cleaning + cleanAmount,
  `${before.now.units[0].totals.cleaning} -> ${nowB.units[0].totals.cleaning}`);

/* ---------- 2. a bill dated last month ---------- */
const billDay = `${lastMonth}-17`, billAmount = 12345;
r = await call('POST', '/api/expenses', { unitId: unit.id, category: 'water', amount: billAmount, incurredOn: billDay, chargeTo: 'owner', reference: 'CHK-WATER', description: 'Water check bill', receiptDocumentId: await receiptFor(unit.id) });
check('bill with a past bill date recorded', r.status === 201, r.text);
const billId = r.json?.id;
r = await call('POST', '/api/expenses', { unitId: unit.id, category: 'water', amount: 100, chargeTo: 'owner' });
check('a bill without a date is refused', r.status === 422, r.text);

const lastB = await breakdown(lastMonth, q);
const nowB2 = await breakdown(thisMonth, q);
const bill = lastB.items.find(i => i.id === billId);
check('the bill is in its bill-date month, as a bill, with its date', !!bill && bill.incurredOn === billDay && bill.source === 'bill' && bill.kind === 'water' && bill.amount === billAmount, JSON.stringify(bill));
check('the bill is not in this month', !nowB2.items.some(i => i.id === billId));
check('Utilities card of that month went up by exactly the bill', lastB.units[0].totals.utilities === before.last.units[0].totals.utilities + billAmount);

/* ---------- 3. cards total the table; the owner page and the statement read the same rows ---------- */
check(`${thisMonth}: the cards total the table`, reconciles(nowB2, unit.id));
check(`${lastMonth}: the cards total the table`, reconciles(lastB, unit.id));
if (ownerId) {
  const ownerNow = await breakdown(thisMonth, `ownerId=${encodeURIComponent(ownerId)}`);
  const ownerLast = await breakdown(lastMonth, `ownerId=${encodeURIComponent(ownerId)}`);
  check('owner page (Expenses by unit) lists the clean this month', ownerNow.items.some(i => i.taskId === taskId));
  check('owner page lists the bill last month only', ownerLast.items.some(i => i.id === billId) && !ownerNow.items.some(i => i.id === billId));
  const ownUnitNow = ownerNow.units.find(x => x.unitId === unit.id), ownUnitLast = ownerLast.units.find(x => x.unitId === unit.id);
  check('owner page unit totals equal the unit panel totals', JSON.stringify(ownUnitNow.totals) === JSON.stringify(nowB2.units[0].totals) && JSON.stringify(ownUnitLast.totals) === JSON.stringify(lastB.units[0].totals));

  for (const [month, b, mustHave, mustNot] of [[thisMonth, nowB2, clean?.id, billId], [lastMonth, lastB, billId, clean?.id]]) {
    const lines = await statementLines(month, ownerId, unit.id);
    const line = lines.find(l => l.expenseId === mustHave);
    const expected = b.items.find(i => i.id === mustHave)?.amount;
    check(`${month}: the statement draft carries the cost at the same amount`, !!line && -Number(line.amount) === expected, JSON.stringify({ line, expected }));
    check(`${month}: the statement draft does not carry the other month's cost`, !lines.some(l => l.expenseId === mustNot));
    const ownerPaid = b.items.filter(i => i.unitId === unit.id && i.chargeTo === 'owner');
    check(`${month}: statement expense lines for the unit = the panel's owner-paid rows`,
      sum(lines.map(l => -Number(l.amount))) === sum(ownerPaid.map(i => i.amount)) && sum(ownerPaid.map(i => i.amount)) === b.units[0].totals.deducted,
      `statement ${sum(lines.map(l => -Number(l.amount)))} in ${lines.length} lines, panel ${b.units[0].totals.deducted} in ${ownerPaid.length} rows`);
  }
} else check('owner id of the unit found', false);

/* ---------- 4. a clean imported as done without a cost ---------- */
if (DB_URL) {
  const doneDay = `${lastMonth}-09`, id = `wb-clean-check-${Date.now()}`;
  await db(`INSERT INTO tasks (id, unit_id, kind, state, title, due_at, completed_at, requires_photo, created_at, updated_at)
    VALUES ($1, $2, 'turnover', 'resolved', 'Imported clean, no price', $3, $3, 0, now(), now())`, id, unit.id, `${doneDay}T12:00:00+08:00`);
  let b = await breakdown(lastMonth, q);
  check('an imported finished clean with no cost is listed as uncharged', b.unchargedCleans.some(c => c.taskId === id && c.doneOn === doneDay), JSON.stringify(b.unchargedCleans));
  r = await call('POST', '/api/expenses/clean-charges', { unitId: unit.id, month: lastMonth }, 'operations_staff');
  check('operations staff cannot charge cleans', r.status === 403, String(r.status));
  r = await call('POST', '/api/expenses/clean-charges', { unitId: unit.id, month: lastMonth });
  check('clean-charges charges it', (r.status === 201 || r.status === 200) && r.json.charged.some(c => c.taskId === id && c.day === doneDay), r.text);
  b = await breakdown(lastMonth, q);
  const charged = b.items.find(i => i.taskId === id);
  check('it is now a cleaning cost dated the day it was finished', !!charged && charged.incurredOn === doneDay && charged.source === 'cleaning_job' && charged.amount > 0, JSON.stringify(charged));
  check('and no longer uncharged; the cards still total the table', !b.unchargedCleans.some(c => c.taskId === id) && reconciles(b, unit.id));
  r = await call('POST', '/api/expenses/clean-charges', { unitId: unit.id, month: lastMonth });
  check('charging again adds nothing', r.status === 200 && !r.json.charged.some(c => c.taskId === id), r.text);
  const audits = await db(`SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'expense.clean_catch_up'`, unit.id);
  check('the catch-up is audited', audits.length >= 1);

  /* ---------- 6. a clean the owner workbook already charged, closed the next month ---------- */
  // The workbook recorded each clean as a cleaning cost with no job, dated on the clean's own day; 68 October jobs were
  // only closed on 2 Nov, so November listed them as uncharged and "Charge" dated them 2 Nov: a second charge.
  const stamp = Date.now(), closedOn = `${thisMonth}-01`, closedAt = `${closedOn}T10:00:00+08:00`;
  // Cleaning > Pay by unit: the unit's Basic and Deep jobs of a month, before this step adds its three cleans.
  const payJobs = async month => {
    const u = ((await call('GET', `/api/housekeeping/pay?month=${month}`)).json?.units ?? []).find(x => x.unitId === unit.id);
    return (u?.basic.jobs ?? 0) + (u?.deep.jobs ?? 0);
  };
  const payBefore = { last: await payJobs(lastMonth), now: await payJobs(thisMonth) };
  const workbookClean = (day, n) => db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
    VALUES ($1, $2, 'cleaning', 'Basic clean', 8000, 'MYR', $3, 'owner', now())`, `wb-check-clean-${stamp}-${n}`, unit.id, day);
  const clean6 = (id, day, state, completedAt) => db(`INSERT INTO tasks (id, unit_id, kind, state, title, scheduled_for, completed_at, requires_photo, created_at, updated_at)
    VALUES ($1, $2, 'turnover', $3, 'Clean closed a month late', $4, $5, 0, now(), now())`, id, unit.id, state, `${day}T11:00:00+08:00`, completedAt);
  const covered = `clean-check-covered-${stamp}`, control = `clean-check-control-${stamp}`, late = `clean-check-late-${stamp}`;
  await workbookClean(`${lastMonth}-20`, 1);
  await clean6(covered, `${lastMonth}-20`, 'resolved', closedAt);
  await clean6(control, `${lastMonth}-21`, 'resolved', closedAt);
  b = await breakdown(thisMonth, q);
  check('a clean the workbook charged on its own day is not listed in the month it was closed', !b.unchargedCleans.some(c => c.taskId === covered), JSON.stringify(b.unchargedCleans));
  check('a clean closed late with no charge anywhere is still listed, on the day it was closed', b.unchargedCleans.some(c => c.taskId === control && c.doneOn === closedOn), JSON.stringify(b.unchargedCleans));
  r = await call('POST', '/api/expenses/clean-charges', { unitId: unit.id, month: thisMonth });
  check('clean-charges charges the uncharged one', (r.status === 201 || r.status === 200) && r.json.charged.some(c => c.taskId === control && c.day === closedOn), r.text);
  check('and never the one the workbook charged', !r.json?.charged?.some(c => c.taskId === covered) && !r.json?.skipped?.some(c => c.taskId === covered), r.text);
  check('the workbook clean still has no charge of its own', (await db(`SELECT id FROM expenses WHERE task_id = $1`, covered)).length === 0);
  b = await breakdown(thisMonth, q);
  check(`${thisMonth}: the cards still total the table`, reconciles(b, unit.id));

  // Finished late in the app (POST /complete, dated today): chargeClean looks at the clean's own day too.
  await workbookClean(`${lastMonth}-22`, 2);
  await clean6(late, `${lastMonth}-22`, 'open', null);
  const fd6 = new FormData();
  fd6.append('file', new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'proof.png');
  const up6 = await fetch(`${BASE}/api/tasks/${late}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: fd6 });
  check('proof photo added to the late clean (or storage not set up)', up6.status === 201 || up6.status === 501, String(up6.status));
  r = await call('POST', `/api/tasks/${late}/complete`, { photoIds: [] });
  check('finishing a clean the workbook charged, a month late, charges nothing',
    r.status === 200 && r.json?.cost?.created === false && r.json.cost.reason === 'a clean is already charged on this unit on the day of this clean', r.text);
  check('and it has no charge of its own', (await db(`SELECT id FROM expenses WHERE task_id = $1`, late)).length === 0);

  // Pay by unit counts a clean on its own day, however late it was marked done (chew, 3 Dec 2026: MK2-27-16's 30 Oct
  // clean, marked done on 2 Nov, counted 12 in November's Pay against 11 on the jobs list and the owner statement).
  const payAfter = { last: await payJobs(lastMonth), now: await payJobs(thisMonth) };
  check('pay by unit: the three cleans of last month closed this month count in last month', payAfter.last - payBefore.last === 3, JSON.stringify({ payBefore, payAfter }));
  check('pay by unit: and not in this month, the month they were closed', payAfter.now === payBefore.now, JSON.stringify({ payBefore, payAfter }));
}
done();
