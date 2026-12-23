// What owners are owed goes from Property OS to the books (chew, 21 and 22 Dec 2026; functions/_lib/ownerLedger.ts).
//   - A bill an owner paid for us goes a few seconds after it is entered, and again after it is put on hold or deleted,
//     under the unit's main listing. Several writes at once go together.
//   - Make final: the month goes a few seconds after, each final unit on a line. A draft waits. A unit we rent to let on
//     is there with its rent. One below zero and one we only manage are left off. Unlock final sends nothing.
//   - /api/statements/owner-ledger says how the month stands and records it: with Make final's power only. The books'
//     own words come back when they refuse, and are asked again while busy.
// Not in CI. Needs a fresh local database (harness.mjs), DB_URL pointing at it, and the site started with these in
// .dev.vars, which point it at the stand-in for the engine that this file serves:
//   SCM_ENGINE_API="http://127.0.0.1:8791"  SCM_ENGINE_SITE="http://127.0.0.1:8791"  SCM_ENGINE_SSO_SECRET="not-a-real-secret"
import { createServer } from 'node:http';
import postgres from 'postgres';
import { call, check, done, receiptFor } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const NOV = '2026-11', now = new Date().toISOString();

/* The books: every call kept, and answered as the engine does (engine/backend/src/conts/owner-ledger-routes.ts). `say`
   answers instead once it is set, for one call at a time. */
const calls = [];
const say = [];
const standing = (kind, body) => {
  const lines = body.lines.filter(l => l.kind === kind);
  return { kind, ref: `${kind} CHECK`, day: '2026-11-30', state: lines.length ? 'recorded' : 'none', invoice: null, units: lines.length, totalSen: lines.reduce((n, l) => n + l.payoutSen, 0), message: null };
};
const books = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const path = req.url.replace('/api/claims-forward/owner-ledger', ''), body = JSON.parse(Buffer.concat(chunks).toString());
  calls.push({ path, body });
  const [status, json] = say.shift() ?? [200, path === '/bills' ? { booked: 0, takenBack: 0, left: 0 } : { month: body.month, kinds: ['PS', 'LT'].map(k => standing(k, body)) }];
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(json));
}).listen(8791, '127.0.0.1');
/** The first call from `from` on that `want` accepts, within 14 s; null when none came. */
const until = async (from, want) => {
  for (const end = Date.now() + 14_000; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
    const hit = calls.slice(from).find(want);
    if (hit) return hit;
  }
  return null;
};
const quiet = () => new Promise(r => setTimeout(r, 9_000));

const OWNERS = ['old-o1', 'old-o2', 'old-o3', 'old-o4', 'old-o5'];
const [SHARE, SECOND, RENT, LEASE, BELOW, MANAGED] = ['old-u1', 'old-u1b', 'old-u2', 'old-u3', 'old-u4', 'old-u5'];
const mine = ids => ids.filter(id => id.startsWith('old-'));
const dropAll = async () => {
  for (const o of OWNERS) {
    const statements = 'SELECT id FROM owner_statements WHERE owner_id = $1', units = 'SELECT id FROM units WHERE owner_id = $1';
    for (const t of ['payouts', 'statement_lines', 'statement_units']) await db(`DELETE FROM ${t} WHERE statement_id IN (${statements})`, o);
    for (const t of ['owner_adjustments', 'owner_statements']) await db(`DELETE FROM ${t} WHERE owner_id = $1`, o);
    for (const t of ['company_late_changes', 'owner_report_locks', 'expenses']) await db(`DELETE FROM ${t} WHERE unit_id IN (${units})`, o);
    await db(`UPDATE units SET contract_id = NULL, parent_unit_id = NULL WHERE owner_id = $1`, o);
    for (const t of ['owner_contracts', 'units']) await db(`DELETE FROM ${t} WHERE owner_id = $1`, o);
    await db(`DELETE FROM owners WHERE id = $1`, o);
  }
  await db(`DELETE FROM properties WHERE id = 'old-prop'`);
};
await dropAll();
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ('old-prop', 'Ledger Court', 'Check', 'Check', 'Check', $1, $1)`, now);
for (const o of OWNERS) await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, $1, $1 || '@example.invalid', $2, $2)`, o, now);
for (const [id, owner] of [[SHARE, 'old-o1'], [SECOND, 'old-o1'], [RENT, 'old-o2'], [LEASE, 'old-o3'], [BELOW, 'old-o4'], [MANAGED, 'old-o5']]) {
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, 'old-prop', $2, upper($1), 0, 0, $3, $3)`, id, owner, now);
}
await db(`UPDATE units SET parent_unit_id = $1 WHERE id = $2`, SHARE, SECOND);
for (const [unit, owner, code, model, rent, by] of [[RENT, 'old-o2', 'LT', 'long_term', 81300, null], [LEASE, 'old-o3', 'RTR', 'master_lease', 64700, null], [MANAGED, 'old-o5', 'MANAGE', 'management', 91900, 'company']]) {
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, contract_code, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges, rent_collected_by)
    VALUES ($1 || '-c', $2, $1, $3, 10, '2026-01-01', '2027-06-30', $4, 'management', $5, $6, 0, 0, $7)`, unit, owner, code, now, model, rent, by);
  await db(`UPDATE units SET contract_id = $1 || '-c' WHERE id = $1`, unit);
}
const o2 = async (owner, unitId, kind, amount, description) => (await call('POST', `/api/owners/${owner}/adjustments`, { kind, amount, description, occurredOn: `${NOV}-12`, unitId })).json?.id;

/* ---- the bills owners paid for us ---- */
const receipt = await receiptFor(SECOND);
let from = calls.length;
const bill = await call('POST', '/api/expenses', { unitId: SECOND, category: 'water', amount: 4130, incurredOn: `${NOV}-08`, description: 'Check water', ownerPaid: true, receiptDocumentId: receipt });
const repair = await o2('old-o1', SHARE, 'credit', 2270, 'Check repair paid by the owner');
check('a bill the owner paid is entered', bill.status === 201 && !!repair, bill.text);
const sent = await until(from, c => c.path === '/bills');
const ours = c => (c?.body.credits ?? []).filter(x => mine([x.unitId]).length).map(x => [x.unitId, x.amountSen, x.on, x.bill]).sort();
check('both go to the books, the bill on its own day and under the main listing', JSON.stringify(ours(sent)) === JSON.stringify([[SHARE, 2270, `${NOV}-12`, null], [SHARE, 4130, `${NOV}-08`, 'water']]), JSON.stringify(ours(sent)));
await quiet();
check('two writes together are sent once', calls.slice(from).length === 1, calls.length - from);

from = calls.length;
const held = await call('PATCH', `/api/owners/old-o1/adjustments/${repair}`, { action: 'hold' });
const afterHold = await until(from, c => c.path === '/bills');
check('one put on hold is not owed any more', held.status === 200 && ours(afterHold).length === 1, `${held.text} ${JSON.stringify(ours(afterHold))}`);
await call('PATCH', `/api/owners/old-o1/adjustments/${repair}`, { action: 'release' });
await db(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_at, updated_at)
  VALUES ('old-late', 'old-o1', $1, 'credit', 1900, 'Check: a late change', '2026-11-01', 'stage-lock:check', 'open', 'stage_lock', $2, $2)`, SHARE, now);

/* ---- Make final ---- */
await o2('old-o4', BELOW, 'charge', 3100, 'Check repair');
const units = [SHARE, SECOND, RENT, LEASE, BELOW, MANAGED];
for (const stage of ['income', 'cleaning', 'utilities', 'additional', 'misc', 'o2']) await call('POST', '/api/owner-close/lock', { month: NOV, stage, unitIds: units });
const made = await call('POST', '/api/statements/generate', { period: NOV, ownerIds: OWNERS });
const statementOf = async owner => (await db(`SELECT id FROM owner_statements WHERE owner_id = $1 AND period_start = $2`, owner, `${NOV}-01`))[0]?.id;
const ids = await Promise.all(['old-o1', 'old-o4', 'old-o5'].map(statementOf)), rentId = await statementOf('old-o2');
check('drafts are made, none for the unit we rent to let on', made.status === 202 && made.json.statements.length === 4 && !(await statementOf('old-o3')), made.text);
await quiet();

from = calls.length;
const final = await call('POST', '/api/statements/finalise', { statementIds: ids });
check('three statements are made final', final.json?.finalised === 3, final.text);
const month = await until(from, c => c.path === '/month');
check('the bills go first, then the month', calls[from]?.path === '/bills' && !!month, JSON.stringify(calls.slice(from).map(c => c.path)));
const lines = m => (m?.body.lines ?? []).filter(l => mine([l.unitId]).length).map(l => [l.kind, l.unitId, l.payoutSen, l.o2.length, !!l.statementId]).sort();
/* What the share is owed: the three credits, less the owner's 75% of the water bill. */
check('a line for the share with both listings, and the rent of the one we let on; not the one below zero or managed',
  JSON.stringify(lines(month)) === JSON.stringify([['LT', LEASE, 64700, 0, false], ['PS', SHARE, 4130 + 2270 + 1900 - 3098, 3, true]]), JSON.stringify(lines(month)));
const its = month?.body.lines.find(l => l.unitId === SHARE)?.o2 ?? [];
check('its O2 say what each is: a bill, a repair, a late change that is not owed from entry',
  JSON.stringify(its.map(x => [x.amountSen, x.bill, x.late, x.id === null]).sort()) === JSON.stringify([[1900, null, true, true], [2270, null, false, false], [4130, 'water', false, false]].sort()), JSON.stringify(its));
check('the draft waits', month?.body.waitingStatements.includes(rentId) && month.body.waitingUnits.includes(RENT) && !month.body.waitingUnits.includes(LEASE), JSON.stringify(month?.body.waitingUnits));

/* ---- the Unit report's line ---- */
const read = await call('GET', `/api/statements/owner-ledger?month=${NOV}`);
check('it says how the month stands, and what is left off', read.status === 200 && read.json.billsLeft === 0 && read.json.waiting >= 1
  && JSON.stringify(read.json.leftOff.filter(l => mine([l.unitId]).length).map(l => [l.unitId, l.why]).sort()) === JSON.stringify([[BELOW, 'below_zero'], [MANAGED, 'managed']]), read.text);
check('nothing is written by looking', calls.slice(-2).every(c => c.body.check === true));
check('before November 2026 is in AutoCount', (await call('GET', '/api/statements/owner-ledger?month=2026-10')).status === 422);
for (const method of ['GET', 'POST']) {
  const r = await call(method, `/api/statements/owner-ledger${method === 'GET' ? `?month=${NOV}` : ''}`, method === 'POST' ? { month: NOV } : undefined, 'finance_admin');
  check(`${method} needs Make final's power`, r.status === 403, r.text);
}

say.push([409, { error: 'busy', message: 'Busy.' }]);
from = calls.length;
const post = await call('POST', '/api/statements/owner-ledger', { month: NOV });
check('Record in the books: asked again while busy, then done', post.status === 200 && post.json.kinds?.[0]?.state === 'recorded' && calls.slice(from, from + 3).map(c => c.path).join() === '/bills,/bills,/month', `${post.text} ${JSON.stringify(calls.slice(from).map(c => c.path))}`);
const [log] = await db(`SELECT after_state FROM audit_log WHERE action = 'owner_ledger.record' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, NOV);
check('it is in the history', JSON.parse(log?.after_state ?? '{}')['PS CHECK']?.state === 'recorded', JSON.stringify(log));
say.push([200, { booked: 0, takenBack: 0, left: 0 }], [409, { error: 'not_booked', message: 'Nothing was recorded. Check: the period is closed.' }]);
const no = await call('POST', '/api/statements/owner-ledger', { month: NOV });
check("the books' reason comes back", no.status === 409 && /the period is closed/.test(no.text), no.text);

await quiet();
from = calls.length;
await call('POST', '/api/statements/unlock-final', { statementId: ids[0], reason: 'Check' });
await quiet();
check('Unlock final sends nothing', calls.length === from, calls.length - from);

for (const stage of ['o2', 'misc', 'additional', 'utilities']) await call('POST', '/api/owner-close/unlock', { month: NOV, stage, unitIds: units });
from = calls.length;
const gone = await call('DELETE', `/api/expenses/${bill.json?.id}`);
const afterDelete = await until(from, c => c.path === '/bills');
check('a deleted bill is not owed any more', gone.status === 200 && JSON.stringify(ours(afterDelete)) === JSON.stringify([[SHARE, 2270, `${NOV}-12`, null]]), `${gone.text} ${JSON.stringify(ours(afterDelete))}`);
await dropAll();
books.close();
done();
