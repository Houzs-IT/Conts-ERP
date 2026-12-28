// What owners are owed goes from Property OS to the books (chew, 21 and 22 Dec 2026; functions/_lib/ownerLedger.ts).
//   - A bill an owner paid for us goes a few seconds after it is entered, and again after it is put on hold or deleted,
//     under the unit's main listing. Several writes at once go together.
//   - Make final: the month goes a few seconds after, each final unit on a line. A draft waits. A unit we rent to let on
//     is there with its rent. One that is short is there at nothing, with what goes to the next month among its O2. One we
//     only manage is beside them, with our fee, every bill we paid for it and its O2. Then what guests paid goes to the
//     months they stayed. Unlock final sends nothing.
//   - /api/statements/owner-ledger says how the month stands and records it: with Make final's power only. The books'
//     own words come back when they refuse, and are asked again while busy.
//   - Paid (/api/statements/owner-payments) sends the ticked units to the engine as the person who pressed it, each for
//     exactly what its final statement says. A unit that a payment voucher pays counts as paid: its statement cannot go
//     back to draft or be edited, and it is owed again once the voucher is cancelled.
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
const SIGN_ON = '/api/conts-sso', PAY = '/api/scm/payment-vouchers/owners', SIGN_OUT = '/api/auth/logout';

/* The books: every call kept, and answered as the engine does (engine/backend/src/conts/owner-ledger-routes.ts,
   stay-months-routes.ts and owner-payments.ts). `say` answers instead once it is set, for one call at a time. */
const calls = [];
const say = [];
const BANKS = [{ code: 'CHECK-BANK', name: 'CHECK BANK', isDefault: true }];
const standing = (kind, body) => {
  const lines = kind === 'LM' ? body.managed.map(u => ({ payoutSen: u.feeSen })) : body.lines.filter(l => l.kind === kind);
  return { kind, ref: `${kind} CHECK`, day: '2026-11-30', state: lines.length ? 'recorded' : 'none', invoice: null, units: lines.length, totalSen: lines.reduce((n, l) => n + l.payoutSen, 0), message: null };
};
const answer = {
  '/bills': () => ({ booked: 0, takenBack: 0, left: 0 }),
  '/month': body => ({ month: body.month, kinds: ['PS', 'LT', 'LM'].map(k => standing(k, body)), ...(body.check ? { banks: BANKS } : {}) }),
  '/stay-months': () => ({ kinds: [{ kind: 'STAY', ref: 'STAY CHECK', day: '2026-11-30', state: 'recorded', invoice: null, units: 1, totalSen: -4200, message: null }] }),
  [SIGN_ON]: () => ({ token: 'check-token' }),
  [PAY]: body => ({ month: body.month, vouchers: [{ kind: 'PS', ref: 'PS CHECK', id: 'old-pv', pvNumber: 'CHECK-PV-1', units: body.units.length, totalSen: body.units.reduce((n, u) => n + u.amountSen, 0), posted: true, problem: null }] }),
  [SIGN_OUT]: () => ({ ok: true }),
};
const books = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const path = req.url.replace(/^\/api\/claims-forward(\/owner-ledger)?/, ''), body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  // Anything else the site asks the engine for (a page left open, say) is not part of this check.
  if (!answer[path]) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
  calls.push({ path, body, as: req.headers.authorization ?? null });
  const [status, json] = say.shift() ?? [200, answer[path](body)];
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
  await db(`DELETE FROM scm.payment_vouchers WHERE pv_number = 'CHECK-PV-1'`);
  await db(`DELETE FROM scm.ap_invoices WHERE invoice_number LIKE 'CHECK-OWNERS-%'`);
  await db(`DELETE FROM scm.suppliers WHERE code = 'CHECK-OWNERS'`);
  await db(`DELETE FROM scm.accounts WHERE account_code = 'CHECK-BANK'`);
};
await dropAll();
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ('old-prop', 'Ledger Court', 'Check', 'Check', 'Check', $1, $1)`, now);
for (const o of OWNERS) await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, $1, $1 || '@example.invalid', $2, $2)`, o, now);
for (const [id, owner] of [[SHARE, 'old-o1'], [SECOND, 'old-o1'], [RENT, 'old-o2'], [LEASE, 'old-o3'], [BELOW, 'old-o4'], [MANAGED, 'old-o5']]) {
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, 'old-prop', $2, upper($1), 0, 0, $3, $3)`, id, owner, now);
}
await db(`UPDATE units SET parent_unit_id = $1 WHERE id = $2`, SHARE, SECOND);
const contract = async (unit, owner, code, model, rent, more = {}) => {
  const c = { id: `${unit}-c`, from: '2026-01-01', to: '2027-06-30', pct: 10, rentOut: 0, by: null, tenantPays: null, ...more };
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, contract_code, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, rent_out_amount, minimum_guarantee, misc_charges, rent_collected_by, tenant_pays)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'management', $9, $10, $11, 0, 0, $12, $13)`, c.id, owner, unit, code, c.pct, c.from, c.to, now, model, rent, c.rentOut, c.by, c.tenantPays);
  await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, c.id, unit);
};
await contract(RENT, 'old-o2', 'LT', 'long_term', 81300);
await contract(LEASE, 'old-o3', 'RTR', 'master_lease', 64700, { rentOut: 70400 });
/* The one we only manage has a new contract from January: its November is the earlier one's. */
await contract(MANAGED, 'old-o5', 'MANAGE', 'management', 91900, { to: '2026-12-31', by: 'company', tenantPays: 'electricity' });
await contract(MANAGED, 'old-o5', 'MANAGE', 'management', 104500, { id: `${MANAGED}-c2`, from: '2027-01-01', to: '2027-12-31', pct: 20, by: 'company' });
for (const [kind, amount] of [['internet', 2100], ['electricity', 3300]]) {
  await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
    VALUES ('old-bill-' || $2, $1, $2, 'Check ' || $2, $3, 'MYR', $4, 'owner', $5)`, MANAGED, kind, amount, `${NOV}-10`, now);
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
await o2('old-o5', MANAGED, 'credit', 4700, 'Check TNB, from the tenant');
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
const stays = await until(from, c => c.path === '/stay-months');
check('the bills go first, then the month, and last its stays', calls[from]?.path === '/bills' && !!month && calls.at(-1) === stays
  && JSON.stringify(stays?.body) === JSON.stringify({ month: NOV, check: false }), JSON.stringify([calls.slice(from).map(c => c.path), stays?.body]));
const tenantPays = Object.fromEntries((calls[from]?.body.credits ?? []).filter(c => mine([c.unitId]).length).map(c => [c.unitId, c.tenantPays ?? null]));
check('a credit on one we only manage says which bills its tenant pays; on any other, nothing', JSON.stringify([tenantPays[SHARE], tenantPays[MANAGED], Object.keys(tenantPays).length]) === JSON.stringify([null, ['electricity'], 2]), JSON.stringify(tenantPays));
const lines = m => (m?.body.lines ?? []).filter(l => mine([l.unitId]).length).map(l => [l.kind, l.unitId, l.payoutSen, l.o2.length, !!l.statementId]).sort();
/* What the share is owed: the three credits, less the owner's 75% of the water bill. */
check('a line for the share with both listings, the rent of the one we let on, and the one that is short at nothing; not the one we only manage',
  JSON.stringify(lines(month)) === JSON.stringify([['LT', LEASE, 64700, 0, false], ['PS', SHARE, 4130 + 2270 + 1900 - 3098, 3, true], ['PS', BELOW, 0, 2, true]]), JSON.stringify(lines(month)));
const managed = m => (m?.body.managed ?? []).filter(u => mine([u.unitId]).length)
  .map(u => ({ ...u, bills: u.bills.map(b => [b.kind, b.amountSen, /^Check/.test(b.text)]).sort(), o2: u.o2.map(x => [x.amountSen, x.bill, x.late, x.carried]) }));
check('the one we only manage is beside them, on its contract of the month: our fee, the bill on its statement, the one its tenant pays, and its O2',
  JSON.stringify(managed(month)) === JSON.stringify([{ unitId: MANAGED, feeSen: 9190, tenantPays: ['electricity'], bills: [['electricity', 3300, true], ['internet', 2100, true]], o2: [[4700, null, false, false]] }]), JSON.stringify(managed(month)));
const row = (await call('GET', `/api/portfolio/owner-report?month=${NOV}`)).json?.rows?.find(r => r.unitId === MANAGED);
check('and the Unit report still has it as one we only manage, its contract renewed since', row?.group === 'MANAGE' && row.contract === 'LT', JSON.stringify([row?.group, row?.contract]));
check("with them the rent the tenant of the one we let on owes for the month", JSON.stringify((month?.body.rents ?? []).filter(r => mine([r.unitId]).length)) === JSON.stringify([{ unitId: LEASE, amountSen: 70400 }]), JSON.stringify(month?.body.rents));
const o2Of = id => (month?.body.lines.find(l => l.unitId === id)?.o2 ?? []).map(x => [x.amountSen, x.late, x.carried]).sort();
check('what it is short is marked, beside the charge itself', JSON.stringify(o2Of(BELOW)) === JSON.stringify([[-3100, false, false], [3100, false, true]].sort()), JSON.stringify(o2Of(BELOW)));
const its = month?.body.lines.find(l => l.unitId === SHARE)?.o2 ?? [];
check('its O2 say what each is: a bill, a repair, a late change that is not owed from entry',
  JSON.stringify(its.map(x => [x.amountSen, x.bill, x.late, x.id === null]).sort()) === JSON.stringify([[1900, null, true, true], [2270, null, false, false], [4130, 'water', false, false]].sort()), JSON.stringify(its));
check('the draft waits', month?.body.waitingStatements.includes(rentId) && month.body.waitingUnits.includes(RENT) && !month.body.waitingUnits.includes(LEASE), JSON.stringify(month?.body.waitingUnits));

/* ---- the Unit report's line ---- */
const read = await call('GET', `/api/statements/owner-ledger?month=${NOV}`);
const leftOff = r => JSON.stringify(r.json.leftOff.filter(l => mine([l.unitId]).length).map(l => [l.unitId, l.why]).sort());
check('it says how the month stands, and that nothing is left off', read.status === 200 && read.json.billsLeft === 0 && read.json.waiting >= 1 && leftOff(read) === '[]'
  && read.json.kinds.map(k => k.kind).join() === 'PS,LT,LM,STAY', read.text);
check('nothing is written by looking', calls.slice(-3).every(c => c.body.check === true) && new Set(calls.slice(-3).map(c => c.path)).size === 3);
await db(`UPDATE statement_lines SET category = 'accommodation' WHERE statement_id = $1 AND line_type = 'gross'`, ids[2]);
const bare = await call('GET', `/api/statements/owner-ledger?month=${NOV}`);
check('one we only manage that was made final before its rent was on the statement is left off, and said', leftOff(bare) === JSON.stringify([[MANAGED, 'without_rent']]) && managed(calls.findLast(c => c.path === '/month')).length === 0, bare.text);
await db(`UPDATE statement_lines SET category = 'long_term_rent' WHERE statement_id = $1 AND line_type = 'gross'`, ids[2]);
check('before November 2026 is in AutoCount', (await call('GET', '/api/statements/owner-ledger?month=2026-10')).status === 422);
const asFinance = await call('GET', `/api/statements/owner-ledger?month=${NOV}`, undefined, 'finance_admin');
check('who sees the Ledger sees it, and is told what they may do', asFinance.status === 200 && asFinance.json.may.record === false, asFinance.text);
const without = await call('POST', '/api/statements/owner-ledger', { month: NOV }, 'finance_admin');
check("recording needs Make final's power", without.status === 403, without.text);
const outside = await call('GET', `/api/statements/owner-ledger?month=${NOV}`, undefined, 'housekeeper');
check('nobody else sees it', outside.status === 403, outside.text);

say.push([409, { error: 'busy', message: 'Busy.' }]);
from = calls.length;
const post = await call('POST', '/api/statements/owner-ledger', { month: NOV });
check('Record in the books: asked again while busy, then done', post.status === 200 && post.json.kinds?.[0]?.state === 'recorded' && calls.slice(from, from + 4).map(c => c.path).join() === '/bills,/bills,/month,/stay-months', `${post.text} ${JSON.stringify(calls.slice(from).map(c => c.path))}`);
const [log] = await db(`SELECT after_state FROM audit_log WHERE action = 'owner_ledger.record' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, NOV);
check('it is in the history', JSON.parse(log?.after_state ?? '{}')['PS CHECK']?.state === 'recorded', JSON.stringify(log));
say.push([200, { booked: 0, takenBack: 0, left: 0 }], [409, { error: 'not_booked', message: 'Nothing was recorded. Check: the period is closed.' }]);
const no = await call('POST', '/api/statements/owner-ledger', { month: NOV });
check("the books' reason comes back", no.status === 409 && /the period is closed/.test(no.text), no.text);
say.push([200, { booked: 0, takenBack: 0, left: 0 }], [200, { month: NOV, kinds: [] }], [409, { error: 'not_booked', message: 'Nothing was recorded. Check: no such account.' }]);
const noStays = await call('POST', '/api/statements/owner-ledger', { month: NOV });
check('also when it is the stays they refuse', noStays.status === 409 && /no such account/.test(noStays.text), noStays.text);

/* ---- paid ---- */
const owed = lines(month).find(l => l[1] === SHARE)[2], LEASED = 64700;
/* The month's two bills, as the engine keeps them. */
const [supplier] = await db(`INSERT INTO scm.suppliers (company_id, code, name) VALUES (1, 'CHECK-OWNERS', 'Check') RETURNING id`);
await db(`INSERT INTO scm.accounts (company_id, account_code, account_name, account_type) VALUES (1, 'CHECK-BANK', 'Check', 'ASSET')`);
for (const [kind, unitId, statementId, amount] of [['PS', SHARE, ids[0], owed], ['LT', LEASE, null, LEASED]]) {
  const [bill] = await db(`INSERT INTO scm.ap_invoices (company_id, invoice_number, supplier_id, invoice_date, total_sen, owner_month, owner_kind)
    VALUES (1, $1, $5, '2026-11-30', $2, $3, $4) RETURNING id`, `CHECK-OWNERS-${kind}`, amount, NOV, kind, supplier.id);
  await db(`INSERT INTO scm.ap_invoice_lines (company_id, invoice_id, line_no, debit_account_code, amount_sen, unit_id, owner_statement_id) VALUES (1, $1, 1, 'CHECK-BANK', $2, $3, $4)`, bill.id, amount, unitId, statementId);
}
const inBooks = async () => (await call('GET', `/api/statements/owner-ledger?month=${NOV}`)).json;
const unitsOf = b => b.units.filter(u => mine([u.unitId]).length).map(u => [u.kind, u.unitId, u.statementId, u.sen, u.dueSen, u.paidBy]).sort();
let owing = await inBooks();
check('the Unit report reads what the books owe each unit, the banks, and what the person may do', JSON.stringify([unitsOf(owing), owing.banks, owing.may])
  === JSON.stringify([[['LT', LEASE, null, LEASED, LEASED, null], ['PS', SHARE, ids[0], owed, owed, null], ['PS', BELOW, ids[1], null, 0, null]], BANKS, { record: true, pay: true, approve: true }]), JSON.stringify([unitsOf(owing), owing.banks, owing.may]));

const paidOn = `${NOV}-28`, share = { kind: 'PS', statementId: ids[0], unitId: SHARE, amountSen: owed }, leased = { kind: 'LT', statementId: null, unitId: LEASE, amountSen: LEASED };
const pay = (over, role) => call('POST', '/api/statements/owner-payments', { month: NOV, paidOn, bank: 'CHECK-BANK', units: [share, leased], ...over }, role);
from = calls.length;
for (const [what, over, status, said] of [
  ['before November 2026', { month: '2026-10' }, 422, /AutoCount/], ['with no day', { paidOn: '' }, 422, /day it was paid/], ['with nothing ticked', { units: [] }, 422, /Tick the units/],
  ['for nothing', { units: [{ ...share, amountSen: 0 }] }, 422, /more than nothing/], ['for another amount', { units: [{ ...share, amountSen: owed + 1 }] }, 409, /made final for another amount/],
  ['of a unit with nothing final', { units: [leased, { kind: 'LT', statementId: rentId, unitId: RENT, amountSen: 500 }] }, 409, /not on a final statement/],
]) { const r = await pay(over); check(`Paid ${what} is refused`, r.status === status && said.test(r.text), r.text); }
const noRight = await pay({}, 'operations_manager');
check("Paid needs Edit on the Ledger", noRight.status === 403, noRight.text);
check('none of them reached the books', calls.slice(from).every(c => c.path !== PAY && c.path !== SIGN_ON), JSON.stringify(calls.slice(from).map(c => c.path)));

/* The older payouts: one under way has the money already; one still to be sent is dropped once Paid has recorded it. */
const payout = (id, state) => db(`INSERT INTO payouts (id, statement_id, owner_id, amount, currency, state, method, bank_last4, created_at)
  SELECT $1, id, owner_id, 100, 'MYR', $2, 'bank_transfer', '0000', '2026-12-01T00:00:00Z' FROM owner_statements WHERE id = $3`, id, state, ids[0]);
const payoutState = async id => (await db(`SELECT state FROM payouts WHERE id = $1`, id))[0]?.state;
await db(`DELETE FROM payouts WHERE id LIKE 'check-pay-%'`);
await payout('check-pay-1', 'processing');
from = calls.length;
const sending = await pay({});
check('Paid is refused while a payout of the statement is being transferred', sending.status === 409 && /being transferred, on Payouts/.test(sending.text) && calls.length === from, sending.text);
await db(`UPDATE payouts SET state = 'pending' WHERE id = 'check-pay-1'`);

from = calls.length;
const paid = await pay({});
const went = calls.slice(from);
check('Paid goes to the engine as the person, once, and signs out', paid.status === 200 && went.map(c => c.path).join() === [SIGN_ON, PAY, SIGN_OUT].join() && went[0].body.once === true
  && went[1].as === 'Bearer check-token' && went[2].as === 'Bearer check-token', `${paid.text} ${JSON.stringify(went.map(c => [c.path, c.as]))}`);
const who = JSON.parse(Buffer.from(went[0].body.assertion.split('.')[0], 'base64url').toString());
check('and says who pressed it, with their Ledger level', who.email === 'management@theconts.com' && who.access.ledger === 'full', JSON.stringify(who));
check('with the ticked units, the day and the bank', JSON.stringify(went[1].body) === JSON.stringify({ month: NOV, paidOn, bank: 'CHECK-BANK', units: [share, leased] }), JSON.stringify(went[1].body));
check('a payout not sent yet is cancelled', (await payoutState('check-pay-1')) === 'cancelled', await payoutState('check-pay-1'));
const [payLog] = await db(`SELECT after_state FROM audit_log WHERE action = 'owner_ledger.pay' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, NOV);
check('it is in the history', JSON.stringify(JSON.parse(payLog?.after_state ?? '{}')) === JSON.stringify({ paidOn, 'PS CHECK': { voucher: 'CHECK-PV-1', units: 2, total: owed + LEASED, posted: true } }), JSON.stringify(payLog));
say.push([200, { token: 'check-token' }], [409, { error: 'not_booked', message: 'Nothing was recorded. Check: already on a voucher.' }]);
const twice = await pay({});
check("the books' reason comes back", twice.status === 409 && /already on a voucher/.test(twice.text), twice.text);
say.push([403, { error: 'Account is disabled' }]);
const shut = await pay({});
check("a person the engine does not sign on is told so", shut.status === 403 && /disabled/.test(shut.text), shut.text);

/* The voucher as the engine makes it: waiting to be approved, then in the ledger, then cancelled. */
const [pv] = await db(`INSERT INTO scm.payment_vouchers (company_id, pv_number, voucher_date, payee_name, credit_account_code, total_sen, status, owner_month, owner_kind)
  VALUES (1, 'CHECK-PV-1', $1, 'Check', 'CHECK-BANK', $2, 'DRAFT', $3, 'PS') RETURNING id`, paidOn, owed, NOV);
await db(`INSERT INTO scm.payment_voucher_lines (company_id, pv_id, line_no, description, debit_account_code, amount_sen, unit_id, owner_statement_id) VALUES (1, $1, 1, 'Check', 'CHECK-BANK', $2, $3, $4)`, pv.id, owed, SHARE, ids[0]);
const paidBy = async () => unitsOf(await inBooks()).find(u => u[1] === SHARE)[5];
const unlock = () => call('POST', '/api/statements/unlock-final', { statementId: ids[0], reason: 'Check' });
const adjust = () => call('POST', `/api/statements/${ids[0]}/adjust`, { label: 'Check', amount: 100 });
const stateNow = async () => (await db(`SELECT state FROM owner_statements WHERE id = $1`, ids[0]))[0].state;
check('a voucher waiting to be approved shows as such', JSON.stringify(await paidBy()) === JSON.stringify({ no: 'CHECK-PV-1', on: paidOn, posted: false }), JSON.stringify(await paidBy()));
const early = await unlock(), edited = await adjust();
check('its statement can be neither unlocked nor edited', early.status === 409 && /CHECK-PV-1 pays this statement and waits/.test(early.text) && edited.status === 409 && /CHECK-PV-1 pays/.test(edited.text), `${early.text} ${edited.text}`);
await db(`UPDATE scm.payment_vouchers SET status = 'POSTED' WHERE id = $1`, pv.id);
await payout('check-pay-2', 'pending');
const markPaid = await call('PATCH', '/api/payouts', { id: 'check-pay-2', state: 'paid' });
const runIt = await call('POST', '/api/payouts/run', { payoutIds: ['check-pay-2'] });
check('a payout of a statement a voucher pays is neither run nor marked paid', markPaid.status === 409 && /CHECK-PV-1 pays this statement/.test(markPaid.text) && runIt.status >= 400 && (await payoutState('check-pay-2')) === 'pending', `${markPaid.text} ${runIt.text}`);
await db(`DELETE FROM payouts WHERE id LIKE 'check-pay-%'`);
const after = await unlock();
check('in the ledger it is paid: Unlock final keeps the statement, with nothing to post', (await paidBy()).posted === true && after.status === 200 && after.json.outcome === 'paid' && after.json.posted.length === 0 && (await stateNow()) === 'finalised', after.text);
await db(`UPDATE scm.payment_vouchers SET status = 'CANCELLED' WHERE id = $1`, pv.id);
check('cancelled, the unit is owed again', (await paidBy()) === null);

/* Its difference went to a later month while it was paid: with the voucher cancelled since, it stays final. */
await db(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_at, updated_at)
  SELECT 'check-sent-on', owner_id, $2, 'credit', 5000, 'Check', '2027-01-01', 'final-unlock:' || id, 'open', 'stage_lock', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z' FROM owner_statements WHERE id = $1`, ids[0], SHARE);
const kept = await unlock();
check('cancelled after its difference was sent on: Unlock final keeps the statement', kept.json?.outcome === 'paid' && (await stateNow()) === 'finalised', kept.text);
await db(`DELETE FROM owner_adjustments WHERE reference = 'final-unlock:' || $1`, ids[0]);

await quiet();
from = calls.length;
const back = await unlock();
check('and its statement goes back to draft', back.json?.outcome === 'draft' && (await stateNow()) === 'provisional', back.text);
await quiet();
check('Unlock final sends nothing', calls.length === from, calls.length - from);
owing = await inBooks();
check('the books keep owing it until it is final again', JSON.stringify(unitsOf(owing).find(u => u[1] === SHARE)) === JSON.stringify(['PS', SHARE, ids[0], owed, null, null]), JSON.stringify(unitsOf(owing)));

for (const stage of ['o2', 'misc', 'additional', 'utilities']) await call('POST', '/api/owner-close/unlock', { month: NOV, stage, unitIds: units });
from = calls.length;
const gone = await call('DELETE', `/api/expenses/${bill.json?.id}`);
const afterDelete = await until(from, c => c.path === '/bills');
check('a deleted bill is not owed any more', gone.status === 200 && JSON.stringify(ours(afterDelete)) === JSON.stringify([[SHARE, 2270, `${NOV}-12`, null], [MANAGED, 4700, `${NOV}-12`, null]]), `${gone.text} ${JSON.stringify(ours(afterDelete))}`);
await dropAll();
books.close();
done();
