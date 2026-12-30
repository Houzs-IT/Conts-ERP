// Recording scanned utility bills (plan docs/superpowers/plans/2026-11-02-utility-bill-scan.md Task 4;
// functions/_lib/utilityScan.ts) on a throwaway database (scripts/dev-pglite.mjs: every migration and the demo data).
// Pinned: a page becomes an expense with its period and its page as the receipt; a period crossing the contract start is
// split by days (the SOP example: RM 310 -> RM 40 shared, RM 270 the owner's alone); "Owner paid" gives the full bill
// back; the account learns its marks; a page or a unit/kind/month already recorded is refused; the payment request
// lists only the bills the company pays, at the full bill; a bill scanned after its month stays in it until it is closed;
// a bill for a month before the unit's contract is deducted, owner line and all, the month the contract starts; a page
// for a bill finance sent back takes its place and sends the same request again, never a second one.
//
// Run: node scripts/api-checks/utility-scan.mjs           (PORT defaults to 55479)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import postgres from 'postgres';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55479);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');

const out = await build({ entryPoints: [join(root, 'functions/_lib/utilityScan.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const tmp = mkdtempSync(join(tmpdir(), 'utility-scan-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
const env = { HYPERDRIVE: { connectionString: url } };
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });
const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } });

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` :: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };
const session = { userId: (await sql`select id from users order by id limit 1`)[0].id, fullName: 'Check' };
const now = new Date().toISOString();

// Two units with owners and no statements in Aug-Oct 2027; unit A's contract starts 11 Sep 2027.
const [A, B] = await sql`select u.id, u.owner_id from units u where u.parent_unit_id is null and u.owner_id is not null order by u.id limit 2`;
await sql`insert into owner_contracts ${sql({ id: 'chk-scan-a', unit_id: A.id, owner_id: A.owner_id, management_fee_pct: 20, model: 'management', revenue_model: 'management', starts_on: '2027-09-11', ends_on: null, minimum_guarantee: 0, misc_charges: 0, created_at: now })}`;
const page = async () => {
  const id = randomUUID();
  await sql`insert into documents (id, kind, file_name, mime_type, byte_size, storage_key, created_at) values (${id}, 'receipt', 'p.jpg', 'image/jpeg', 10, ${'documents/x/' + id}, ${now})`;
  return id;
};
const BATCH = 'batch-1';
const scan = async (read) => {
  const id = randomUUID();
  await sql`insert into utility_bill_scans (id, batch_id, document_id, model, read, colour, created_by, created_at)
    values (${id}, ${BATCH}, ${await page()}, 'claude-sonnet-5-5', ${sql.json(read)}, 'green', ${session.userId}, ${now})`;
  return id;
};
const READ = { kind: 'electricity', provider: 'TNB', billMonth: '2027-09', accountNoVisible: '2104010945XX02', accountNoFull: null, depositSen: 99838, buildingName: 'Agile', ownerName: 'Tan', meterCurrent: 4410 };

// The SOP example on unit A: RM 310, 15 Aug-14 Sep, contract from 11 Sep.
const s1 = await scan(READ);
// Unit B, the owner paid it, no period printed.
const s2 = await scan({ ...READ, accountNoVisible: '2200118899XX11', depositSen: null, meterCurrent: 812 });
const r = await M.recordScannedBills(env, session, BATCH, [
  { scanId: s1, unitId: A.id, kind: 'electricity', billMonth: '2027-09', periodFrom: '2027-08-15', periodTo: '2027-09-14', amountSen: 31000 },
  { scanId: s2, unitId: B.id, kind: 'electricity', billMonth: '2027-09', amountSen: 4510, ownerPaid: true },
]);
check('two pages recorded', r.ok && r.recorded === 2 && r.ownerLines === 2, r);
check('the save lists what finance pays: TNB, one bill at RM 310 (the owner-paid one is not there)', r.ok && r.toPay.length === 1 && r.toPay[0].provider === 'TNB' && r.toPay[0].count === 1 && r.toPay[0].amountSen === 31000, r.toPay);

const [e1] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${s1}`;
check('split: the expense keeps the 4 days inside the contract (RM 40)', e1?.amount === 4000 && !e1.record_only, e1);
check('the expense keeps its period and its page as the receipt', e1?.period_from === '2027-08-15' && e1?.period_to === '2027-09-14' && !!e1?.receipt_document_id, e1);
const [doc1] = await sql`select unit_id from documents where id = ${e1?.receipt_document_id ?? ''}`;
check('the page, uploaded with no unit, becomes the receipt of its unit once recorded', doc1?.unit_id === A.id, doc1);
check('the deduction month is the bill month (nothing final)', e1?.deduct_month === '2027-09', e1?.deduct_month);
const adj1 = await sql`select * from owner_adjustments where expense_id = ${e1?.id}`;
check("split: RM 270 the owner's alone, as an open O2 charge on the bill's month", adj1.length === 1 && adj1[0].amount === -27000 && adj1[0].kind === 'charge' && adj1[0].state === 'open' && adj1[0].owner_id === A.owner_id && adj1[0].occurred_on === '2027-09-01', adj1);

const [e2] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${s2}`;
const adj2 = await sql`select * from owner_adjustments where expense_id = ${e2?.id}`;
check('owner paid: the bill is recorded whole and the full RM 45.10 goes back as an O2 credit', e2?.amount === 4510 && adj2.length === 1 && adj2[0].amount === 4510 && adj2[0].kind === 'credit', { e2, adj2 });

const marks = await sql`select m.* from utility_account_marks m join unit_utility_accounts a on a.id = m.account_id where a.unit_id = ${A.id} and a.kind = 'electricity'`;
check('the account learns its marks (pattern, deposit, meter, month)', marks.length === 1 && marks[0].account_no_pattern === '2104010945XX02' && marks[0].deposit_sen === 99838 && Number(marks[0].last_meter_reading) === 4410 && marks[0].last_bill_month === '2027-09', marks);
const accA = await sql`select account_no from unit_utility_accounts where unit_id = ${A.id} and kind = 'electricity'`;
check('a unit with no account of the kind gets one, never with an empty number', accA.length >= 1 && accA.every(a => a.account_no), accA);

// Next month's page for unit A matches green from the marks alone.
const { accounts } = await M.scanContext(env);
const { matchBill } = await import(pathToFileURL(join(root, 'src/lib/utilityMatch.ts')).href);
const m2 = matchBill({ ...READ, billMonth: '2027-10', currentChargesSen: 30000, meterPrevious: 4410 }, accounts, []);
check("next month's page matches unit A green from what it learnt", m2.colour === 'green' && accounts.find(a => a.accountId === m2.accountId)?.unitId === A.id, m2);

// The same save again (its answer was lost): nothing is written twice, and it still says what finance pays.
const again = await M.recordScannedBills(env, session, BATCH, [
  { scanId: s1, unitId: A.id, kind: 'electricity', billMonth: '2027-09', periodFrom: '2027-08-15', periodTo: '2027-09-14', amountSen: 31000 },
  { scanId: s2, unitId: B.id, kind: 'electricity', billMonth: '2027-09', amountSen: 4510, ownerPaid: true },
]);
const counts = await sql`select (select count(*)::int from expenses e join utility_bill_scans s on s.expense_id = e.id where s.batch_id = ${BATCH}) e, (select count(*)::int from owner_adjustments where expense_id is not null) a`;
check('the same save again records nothing twice and still lists what finance pays', again.ok && again.recorded === 0 && again.alreadyDone === 2 && again.toPay.length === 1 && again.toPay[0].amountSen === 31000 && counts[0].e === 2 && counts[0].a === 2, { again, counts });
const s3 = await scan(READ);
const twin = await M.recordScannedBills(env, session, BATCH, [{ scanId: s3, unitId: A.id, kind: 'electricity', billMonth: '2027-09', amountSen: 31000 }]);
check('another page for the same unit, kind and month is refused', !twin.ok && twin.code === 'ALREADY_RECORDED', twin);
const bad = await M.recordScannedBills(env, session, BATCH, [{ scanId: s3, unitId: A.id, kind: 'electricity', billMonth: '2027-10', amountSen: 0 }]);
check('no amount is refused before anything is written', !bad.ok && bad.status === 422, bad);

// A bill wholly before the contract: kept record-only, the whole bill the owner's.
const s4 = await scan({ ...READ, billMonth: '2027-08' });
const r4 = await M.recordScannedBills(env, session, BATCH, [{ scanId: s4, unitId: A.id, kind: 'electricity', billMonth: '2027-08', periodFrom: '2027-07-15', periodTo: '2027-08-14', amountSen: 9000 }]);
const [e4] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${s4}`;
const adj4 = await sql`select amount, occurred_on from owner_adjustments where expense_id = ${e4?.id}`;
check("wholly before the contract: it stays August's bill, and September, the contract's first month, deducts it", r4.ok && r4.rolled.length === 1 && r4.rolled[0].deductMonth === '2027-09'
  && e4?.incurred_on === '2027-08-31' && e4?.deduct_month === '2027-09' && e4?.rolled === true && adj4[0]?.occurred_on === '2027-09-01', { r4, e4, adj4 });
check('wholly before the contract: record-only, the whole RM 90 an O2 charge', r4.ok && e4?.record_only === true && adj4.length === 1 && adj4[0].amount === -9000, { r4, e4, adj4 });

// The payment request: only the bills the company pays, at the full bill.
const pay = await M.billsToPay(env, BATCH, [s1, s2, s4]);
check('to pay: TNB, the split bill at its full RM 310 and the August one; not the one the owner paid', pay.length === 1 && pay[0].provider === 'TNB' && pay[0].bills.map(b => b.amountSen).sort().join() === '31000,9000' && pay[0].bills.every(b => b.unitId === A.id) && pay[0].scanIds.sort().join() === [s1, s4].sort().join(), pay);
check("to pay: each bill is dated in the month it is for, not at the end of its printed period: the day its cost is booked on", pay[0].bills.map(b => b.billDate).sort().join() === '2027-08-31,2027-09-30', pay[0].bills);

// A unit with two meters of one kind: each page names its account, and both bills of the month go in.
const [meter1, meter2] = [randomUUID(), randomUUID()];
await sql`insert into unit_utility_accounts (id, unit_id, kind, account_no, provider, created_at, updated_at) values
  (${meter1}, ${B.id}, 'electricity', '220011889911', 'TNB', ${now}, ${now}), (${meter2}, ${B.id}, 'electricity', '220011889922', 'TNB', ${now}, ${now})`;
const [t1, t2] = [await scan({ ...READ, billMonth: '2027-10' }), await scan({ ...READ, billMonth: '2027-10' })];
const two = await M.recordScannedBills(env, session, BATCH, [
  { scanId: t1, unitId: B.id, accountId: meter1, kind: 'electricity', billMonth: '2027-10', amountSen: 1000 },
  { scanId: t2, unitId: B.id, accountId: meter2, kind: 'electricity', billMonth: '2027-10', amountSen: 2000 },
]);
const refs = await sql`select reference from expenses where unit_id = ${B.id} and category = 'electricity' and incurred_on like '2027-10%' order by reference`;
check('two meters on one unit: both bills of the month are recorded, each on its account', two.ok && refs.map(r => r.reference).join() === '220011889911,220011889922', { two, refs });

// The kind corrected by hand: a page read as a TNB electricity bill but recorded as water is not a TNB bill.
const w = await scan({ ...READ, billMonth: '2027-11' });
const rw = await M.recordScannedBills(env, session, BATCH, [{ scanId: w, unitId: B.id, kind: 'water', billMonth: '2027-11', amountSen: 3000 }]);
check('a kind corrected by hand: the provider is not taken from the misread page', rw.ok && rw.toPay.length === 1 && rw.toPay[0].provider !== 'TNB', rw);

// The owner lines go on the unit's owner, the same owner whose statement carries the bill.
const adjOwners = await sql`select distinct a.owner_id from owner_adjustments a join expenses e on e.id = a.expense_id where e.unit_id = ${A.id}`;
check("owner lines are on the unit's owner", adjOwners.length === 1 && adjOwners[0].owner_id === A.owner_id, adjOwners);

// Payment requests keep their bills (chew, 5 Nov 2026; SOP 3.10; functions/_lib/utilityRequests.ts, migration 0219).
const outR = await build({ entryPoints: [join(root, 'functions/_lib/utilityRequests.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
writeFileSync(join(tmp, 'r.mjs'), outR.outputFiles[0].text);
const R = await import(pathToFileURL(join(tmp, 'r.mjs')).href);
check('a scanned bill keeps its "Owner paid this bill" tick on the expense', e2?.owner_paid === true && e1?.owner_paid === false, { e1: e1?.owner_paid, e2: e2?.owner_paid });
check('the save names the bills it sends for payment', pay[0]?.expenseIds?.length === 2 && pay[0].expenseIds.includes(e1?.id) && pay[0].expenseIds.includes(e4?.id), pay[0]?.expenseIds);
const groups = await R.billsToRequest(env, [e1.id, e2.id, e4.id]);
check('to request: TNB, the two bills the company pays at their full bills (RM 310 split, RM 90 record only); not the one the owner paid', groups.length === 1 && groups[0].provider === 'TNB' && groups[0].bills.map(b => b.expenseId).sort().join() === [e1.id, e4.id].sort().join() && groups[0].bills.map(b => b.amountSen).sort().join() === '31000,9000', groups);
check('the request key is the same whatever the order of the bills', await R.requestKey([e1.id, e4.id]) === await R.requestKey([e4.id, e1.id]));
check('the request key differs for other bills', await R.requestKey([e1.id]) !== await R.requestKey([e1.id, e4.id]));
const linked = await R.linkRequest(env, [e1.id, e4.id], { id: 'req-1', requestNo: 'PRQ-2711-001' });
const relinked = await R.linkRequest(env, [e1.id], { id: 'req-2', requestNo: 'PRQ-2711-002' });
const [l1] = await sql`select payment_request_id, payment_request_no from expenses where id = ${e1.id}`;
check('each bill keeps the request it went out on, and a later one does not take it over', linked === 2 && relinked === 0 && l1.payment_request_id === 'req-1' && l1.payment_request_no === 'PRQ-2711-001', { linked, relinked, l1 });
check('a bill already on a request is not sent again', (await R.billsToRequest(env, [e1.id, e4.id])).length === 0);
// A bill with no account provider goes under its kind's name.
const loose = randomUUID();
await sql`insert into expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, charge_to, created_at) values (${loose}, ${B.id}, 'sewerage', 'IWK', 2400, 'MYR', '2027-09-30', '2027-09', 'owner', ${now})`;
const iwk = await R.billsToRequest(env, [loose]);
check('a bill with no account provider goes under its kind: Indah Water', iwk.length === 1 && iwk[0].provider === 'Indah Water' && iwk[0].bills[0].amountSen === 2400, iwk);
// A request sent back (chew, 13 Nov 2026: change it and send it again): "Send again" sends the bills still on it that the
// company pays, at their full bills, and lets go of one the owner now pays.
const on1 = await R.billsOnRequest(env, 'req-1');
check('the bills on a request, at their full bills', on1.bills.map(b => b.expenseId).sort().join() === [e1.id, e4.id].sort().join() && on1.bills.map(b => b.amountSen).sort().join() === '31000,9000' && on1.off.length === 0, on1);
await sql`update expenses set owner_paid = true where id = ${e4.id}`;
const on1b = await R.billsOnRequest(env, 'req-1');
check('a bill now paid by the owner is no longer sent, and is named to let go', on1b.bills.map(b => b.expenseId).join() === e1.id && on1b.off.join() === e4.id, on1b);
const let1 = await R.unlinkRequest(env, on1b.off);
const [l4] = await sql`select payment_request_id, payment_request_no from expenses where id = ${e4.id}`;
check('let go: the bill keeps no request', let1 === 1 && l4.payment_request_id === null && l4.payment_request_no === null, { let1, l4 });
check('a request with no bills has nothing to send', (await R.billsOnRequest(env, 'req-none')).bills.length === 0);

// One bill for two units (chew, 25 Nov 2026): the amount typed for the other unit is its own bill there, each part deducted
// from its owner or not and paid back to its owner or not; the provider is paid once, for the parts no owner paid.
const sp = await scan({ ...READ, billMonth: '2027-12', accountNoVisible: '3300112233XX44' });
const shared = await M.recordScannedBills(env, session, BATCH, [{ scanId: sp, unitId: A.id, kind: 'electricity', billMonth: '2027-12', amountSen: 30000, chargeTo: 'the_conts',
  shares: [{ unitId: B.id, amountSen: 12000, ownerPaid: true }] }]);
const [pA] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${sp}`;
const [pB] = await sql`select * from expenses where split_of = ${pA?.id ?? ''}`;
check('split: this unit keeps what the other part leaves (RM 180), not deducted from its owner', shared.ok && pA?.unit_id === A.id && pA?.amount === 18000 && pA?.charge_to === 'the_conts' && !pA?.owner_paid, { shared, pA });
check('split: the other unit has its own bill of RM 120, paid by its owner, linked to the bill', pB?.unit_id === B.id && pB?.amount === 12000 && pB?.owner_paid === true && pB?.charge_to === 'owner' && pB?.reference === pA?.reference, pB);
const adjB = await sql`select amount, owner_id from owner_adjustments where expense_id = ${pB?.id ?? ''}`;
check("split: the other unit's owner gets their RM 120 back", adjB.length === 1 && adjB[0].amount === 12000 && adjB[0].owner_id === B.owner_id, adjB);
check('split: the company pays the provider once, RM 180 (the part no owner paid)', shared.ok && shared.toPay.length === 1 && shared.toPay[0].amountSen === 18000, shared.ok && shared.toPay);
const payS = await M.billsToPay(env, BATCH, [sp]);
check('split: the payment request takes both parts', payS[0]?.expenseIds?.length === 2 && payS[0].expenseIds.includes(pB?.id), payS);
const reqS = await R.billsToRequest(env, [pA.id, pB.id]);
check('split: asked again from Utility bills, it is one bill of RM 180', reqS.length === 1 && reqS[0].bills.length === 1 && reqS[0].bills[0].expenseId === pA.id && reqS[0].bills[0].amountSen === 18000, reqS);
await R.linkRequest(env, [pA.id, pB.id], { id: 'req-s', requestNo: 'PRQ-2712-001' });
const onS = await R.billsOnRequest(env, 'req-s');
check('split: on its request, one bill and nothing let go', onS.bills.length === 1 && onS.bills[0].amountSen === 18000 && onS.off.length === 0, onS);
const sq = await scan({ ...READ, billMonth: '2028-01' });
const over = await M.recordScannedBills(env, session, BATCH, [{ scanId: sq, unitId: A.id, kind: 'electricity', billMonth: '2028-01', amountSen: 10000, shares: [{ unitId: B.id, amountSen: 10000 }] }]);
check('split: parts that come to the whole bill are refused', !over.ok && over.status === 422, over);
const twice = await M.recordScannedBills(env, session, BATCH, [{ scanId: sq, unitId: A.id, kind: 'electricity', billMonth: '2028-01', amountSen: 10000, shares: [{ unitId: A.id, amountSen: 1000 }] }]);
check('split: the same unit twice is refused', !twice.ok && twice.status === 422, twice);

// A bill scanned after its own month stays in its month while that month is not closed for the unit (chew, 4 Dec 2026:
// while the report is not closed, it goes in its month). One whose month is closed, final or its Utilities locked on the
// Unit report, is a late bill, charged in the month it is scanned (chew, 30 Nov 2026: the owner workbook charged a bill
// when it came in and was paid). Its own month stays the bill's either way.
const nowMonth = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
const [ny, nm] = nowMonth.split('-').map(Number);
const pastMonth = nm === 1 ? `${ny - 1}-12` : `${ny}-${String(nm - 1).padStart(2, '0')}`;
const closedB = await sql`select 'final' as why from owner_statements where owner_id = ${B.owner_id} and period_start = ${`${pastMonth}-01`}
    and state in ('finalised', 'sent', 'paid')
  union all select 'locked' from owner_report_locks where unit_id = ${B.id} and month = ${pastMonth} and stage = 'utilities'`;
check(`unit B's ${pastMonth} is not closed to start with`, closedB.length === 0, closedB);
const sl = await scan({ ...READ, kind: 'water', provider: 'Air Selangor', billMonth: pastMonth, accountNoVisible: '3300229911XX22', depositSen: null, meterCurrent: null });
const own = await M.recordScannedBills(env, session, BATCH, [{ scanId: sl, unitId: B.id, kind: 'water', billMonth: pastMonth, amountSen: 2500 }]);
const [eO] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${sl}`;
check('a bill scanned after its month stays in its month while that month is not closed', own.ok && own.rolled.length === 0
  && String(eO?.incurred_on ?? '').startsWith(pastMonth) && eO?.deduct_month === pastMonth && eO?.rolled === false, { own, eO });
await sql`insert into owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at)
  values (${randomUUID()}, ${pastMonth}, ${B.id}, 'utilities', ${sql.json({})}, ${session.userId}, 'Check', ${now})`;
const si = await scan({ ...READ, kind: 'internet', provider: 'TIME', billMonth: pastMonth, accountNoVisible: '1100229911XX33', depositSen: null, meterCurrent: null });
const late = await M.recordScannedBills(env, session, BATCH, [{ scanId: si, unitId: B.id, kind: 'internet', billMonth: pastMonth, amountSen: 13900 }]);
const [eL] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${si}`;
check('one scanned after its month, with that month locked, is charged in the month it is scanned, as a late bill', late.ok && late.rolled.length === 1
  && String(eL?.incurred_on ?? '').startsWith(pastMonth) && String(eL?.deduct_month ?? '') >= nowMonth && eL?.rolled === true, { late, eL });

// A bill named for the month before the contract whose printed period runs into it (chew agreed on 28 Dec 2026): the days
// inside are shared and the rest is the owner's alone, both on the statement of the month the contract starts. The
// next month's bill is its own month's.
const sc = await scan({ ...READ, kind: 'water', provider: 'Air Selangor', billMonth: '2027-08', accountNoVisible: '3300229911XX44', depositSen: null, meterCurrent: null });
const sd = await scan({ ...READ, kind: 'water', provider: 'Air Selangor', billMonth: '2027-09', accountNoVisible: '3300229911XX44', depositSen: null, meterCurrent: null });
const early = await M.recordScannedBills(env, session, BATCH, [
  { scanId: sc, unitId: A.id, kind: 'water', billMonth: '2027-08', periodFrom: '2027-08-12', periodTo: '2027-09-12', amountSen: 3200 },
  { scanId: sd, unitId: A.id, kind: 'water', billMonth: '2027-09', periodFrom: '2027-09-13', periodTo: '2027-10-12', amountSen: 3000 }]);
const [eC] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${sc}`;
const [eD] = await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${sd}`;
const adjC = await sql`select * from owner_adjustments where expense_id = ${eC?.id ?? ''}`;
check("a bill for the month before the contract: its 2 days inside are shared on the statement of the contract's first month", early.ok && eC?.amount === 200 && !eC.record_only
  && eC.incurred_on === '2027-08-31' && eC.deduct_month === '2027-09' && eC.rolled === true, { early, eC });
check("and its 30 days before it are the owner's alone, on the same statement", adjC.length === 1 && adjC[0].amount === -3000 && adjC[0].occurred_on === '2027-09-01' && adjC[0].state === 'open', adjC);
check("the contract's first month's own bill stays in it", eD?.deduct_month === '2027-09' && eD?.rolled === false && early.ok && early.rolled.length === 1, { early, eD });

// A bill finance sent back, uploaded again (owner, 30 Dec 2026; functions/_lib/utilityReplace.ts, utilityResend.ts): the
// page takes the old bill's place, and the same payment request goes to finance again with the new file. The finance
// system is played by a server here that keeps what it was sent and puts the request back with finance.
const signedIn = { name: 'signed-in', setup(b) {
  b.onResolve({ filter: /_lib\/auth$/ }, a => (/functions\/api\//.test(a.importer) ? { path: 'signed-in', namespace: 'check' } : undefined));
  b.onLoad({ filter: /.*/, namespace: 'check' }, () => ({ contents: 'export const requireSession = async () => ({ session: globalThis.checkSession });' }));
} };
const outP = await build({ stdin: { contents: `export * from './functions/_lib/utilityReplace.ts'; export * from './functions/_lib/utilityResend.ts';
  export { onRequestPost as sendScan } from './functions/api/expenses/utilities/scan/payment-requests.ts';`, resolveDir: root, loader: 'ts' },
  plugins: [signedIn], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
writeFileSync(join(tmp, 'p.mjs'), outP.outputFiles[0].text);
const P = await import(pathToFileURL(join(tmp, 'p.mjs')).href);
globalThis.checkSession = { ...session, email: 'check@example.test', role: 'finance', manage: true };
const sentTo = [];
const finance = createServer((req, res) => {
  let text = '';
  req.on('data', d => { text += d; });
  req.on('end', async () => {
    const id = /payment-request\/([^/]+)\/resubmit$/.exec(req.url)?.[1] ?? null;
    const body = JSON.parse(text), amountSen = body.bills.reduce((n, b) => n + b.amountSen, 0);
    sentTo.push({ again: id, ...body });
    const [row] = id ? await sql`update scm.payment_requests set status = 'SUBMITTED', amount_sen = ${amountSen} where id = ${id} returning request_no` : [{ request_no: 'PRQ-NEW' }];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: id ?? randomUUID(), requestNo: row.request_no, amountSen }));
  });
}).listen(0, '127.0.0.1');
await new Promise(r => finance.once('listening', r));
const withFinance = { ...env, SCM_ENGINE_API: `http://127.0.0.1:${finance.address().port}`, SCM_ENGINE_SITE: 'http://127.0.0.1', SCM_ENGINE_SSO_SECRET: 'check-only',
  MEDIA: { get: async key => ({ arrayBuffer: async () => new TextEncoder().encode(key).buffer }) } };
const send = (scanIds, file = null) => {
  const form = new FormData();
  form.set('data', JSON.stringify({ batchId: BATCH, part: 9, scanIds, provider: 'TNB' }));
  if (file) form.append('file', new File([file], 'new.pdf', { type: 'application/pdf' }));
  return P.sendScan({ request: new Request('http://127.0.0.1/', { method: 'POST', body: form }), env: withFinance }).then(async r => ({ status: r.status, body: await r.json() }));
};
const REC = (scanId, row) => M.recordScannedBills(env, session, BATCH, [{ scanId, kind: 'electricity', ...row }]);
const billOf = async scanId => (await sql`select e.* from expenses e join utility_bill_scans s on s.expense_id = e.id where s.id = ${scanId}`)[0];
const linesOf = async id => (await sql`select amount from owner_adjustments where expense_id = ${id} order by amount`).map(x => x.amount);
/* A bill recorded, sent for payment an hour ago, and sent back by finance: the bill, its scan and its request. */
let made = 0;
const sentBack = async (row, status = 'REJECTED', reason = 'New update') => {
  const scanId = await scan({ ...READ, kind: row.kind ?? 'electricity', billMonth: row.billMonth });
  const r = await REC(scanId, row);
  if (!r.ok) throw new Error(`could not record the bill to send back: ${JSON.stringify(r)}`);
  const bill = await billOf(scanId), id = randomUUID(), no = `PRQ-2801-${String(++made).padStart(3, '0')}`, ago = new Date(Date.now() - 3600e3).toISOString();
  await sql`update documents set created_at = ${new Date(Date.now() - 7200e3).toISOString()} where id = ${bill.receipt_document_id}`;
  await sql`insert into scm.payment_requests (id, company_id, request_no, type, requester_user_id, payee_name, amount_sen, status, reason, created_at)
    values (${id}, 1, ${no}, 'PAYMENT', ${session.userId}, 'TNB', ${row.amountSen}, ${status}, ${reason}, ${ago})`;
  await R.linkRequest(env, [bill.id], { id, requestNo: no });
  return { scanId, bill, id, no };
};
const FEB = { unitId: A.id, billMonth: '2028-02', periodFrom: '2028-01-20', periodTo: '2028-02-19' };
const o1 = await sentBack({ ...FEB, amountSen: 41250 });
const n1 = await scan({ ...READ, billMonth: '2028-02' });
const NEW1 = { ...FEB, amountSen: 48900, dueDate: '2028-03-15' };
const unnamed = await REC(n1, NEW1);
check('sent back: a page that does not name the old bill is refused, and told which bill is there', !unnamed.ok && unnamed.code === 'ALREADY_RECORDED' && unnamed.replaces?.id === o1.bill.id
  && unnamed.replaces.requestNo === o1.no && unnamed.replaces.status === 'REJECTED' && unnamed.replaces.reason === 'New update' && unnamed.replaces.amountSen === 41250 && unnamed.replaces.problem === null, unnamed);
check('sent back: the refusal changes nothing', (await billOf(o1.scanId))?.amount === 41250);
const took = await REC(n1, { ...NEW1, replaces: o1.bill.id });
const b1 = await billOf(n1);
check('sent back: the page takes its place: the same bill, on the same request, at the new amount, with the new page', took.ok && took.recorded === 1 && took.replaced.join() === n1 && b1?.id === o1.bill.id && b1.amount === 48900
  && b1.payment_request_id === o1.id && b1.payment_request_no === o1.no && b1.receipt_document_id !== o1.bill.receipt_document_id && b1.deduct_month === '2028-02', { took, b1 });
check('sent back: the old page lets go of the bill, so it counts once', (await billOf(o1.scanId)) === undefined
  && (await sql`select count(*)::int as n from expenses where unit_id = ${A.id} and category = 'electricity' and incurred_on like '2028-02%'`)[0].n === 1);
const [log1] = await sql`select before_state, after_state from audit_log where action = 'expense.utility_bill_replaced' and entity_id = ${b1.id}`;
check('sent back: the history keeps the old amount and the new one', JSON.stringify(log1 ?? '').includes('41250') && JSON.stringify(log1 ?? '').includes('48900'), log1);
check('sent back: the save lists it for finance at the new amount', took.ok && took.toPay.length === 1 && took.toPay[0].amountSen === 48900, took.toPay);
const w1 = await send([n1], 'new bill');
check('sent back: the same request goes to finance again, with the new amount, due date and file; no second request', w1.status === 200 && w1.body.requestNo === o1.no && w1.body.again === true && sentTo.length === 1
  && sentTo[0].again === o1.id && sentTo[0].bills.length === 1 && sentTo[0].bills[0].amountSen === 48900 && sentTo[0].bills[0].dueDate === '2028-03-15' && sentTo[0].files?.[0]?.name === 'new.pdf' && !sentTo[0].filesAt, { w1, sentTo });
const w2 = await send([n1], 'new bill');
check('sent back: pressed again once it has gone, it only answers with the number', w2.status === 200 && w2.body.requestNo === o1.no && sentTo.length === 1, { w2, n: sentTo.length });
const held = await REC(await scan({ ...READ, billMonth: '2028-02' }), { ...NEW1, amountSen: 50000, replaces: o1.bill.id });
check('a bill finance has is not replaced, even by name', !held.ok && held.code === 'ALREADY_RECORDED' && held.replaces === null, held);
const plain = await scan({ ...READ, billMonth: '2028-03' });
await REC(plain, { unitId: A.id, billMonth: '2028-03', amountSen: 30000 });
const w3 = await send([plain], 'march');
check('a bill on no request still gets a new one', w3.status === 200 && w3.body.requestNo === 'PRQ-NEW' && w3.body.again === undefined && sentTo.at(-1).again === null, { w3, last: sentTo.at(-1) });

// "Send again" on Utility bills after a save whose sending failed: the new page goes along, as the request has only the
// old one; with no newer page it sends none, and the request keeps its files.
const o2 = await sentBack({ unitId: A.id, billMonth: '2028-04', amountSen: 20000 });
await P.resendRequest(withFinance, globalThis.checkSession, o2.id);
check('Send again with no newer page sends no file', sentTo.at(-1).again === o2.id && sentTo.at(-1).files === undefined, sentTo.at(-1));
await sql`update scm.payment_requests set status = 'REJECTED' where id = ${o2.id}`;
const n2 = await scan({ ...READ, billMonth: '2028-04' });
await REC(n2, { unitId: A.id, billMonth: '2028-04', amountSen: 21000, replaces: o2.bill.id });
const r2 = await P.resendRequest(withFinance, globalThis.checkSession, o2.id);
check('Send again after the bill was replaced takes the new page along, with when it was uploaded', r2.amountSen === 21000 && sentTo.at(-1).files?.length === 1 && sentTo.at(-1).filesAt === now, { r2, last: sentTo.at(-1) });

// Its owner lines are worked out again from the page: a part typed by hand is not carried, the days outside the contract are.
const CROSS = { unitId: A.id, kind: 'internet', billMonth: '2027-09', periodFrom: '2027-08-15', periodTo: '2027-09-14' };
const o3 = await sentBack({ ...CROSS, amountSen: 36000, ownerPartSen: 5000 });
check('the old bill to start with: RM 40 shared, RM 50 typed and RM 270 of days the owner bears alone', o3.bill.amount === 4000 && (await linesOf(o3.bill.id)).join() === '-27000,-5000', o3.bill);
const info3 = await P.sentBackBill(env, { unitId: A.id, kind: 'internet', billMonth: '2027-09' });
check('what the screen is told: the whole bill, and the part typed by hand', info3?.amountSen === 36000 && info3.typedPartSen === 5000 && info3.periodFrom === '2027-08-15', info3);
const n3 = await scan({ ...READ, kind: 'internet', billMonth: '2027-09' });
const t3 = await REC(n3, { ...CROSS, amountSen: 62000, replaces: o3.bill.id });
check('replaced: RM 80 shared and RM 540 of days, once', t3.ok && (await billOf(n3))?.amount === 8000 && (await linesOf(o3.bill.id)).join() === '-54000', { t3, lines: await linesOf(o3.bill.id) });

// Its owner paid it after all: the bill comes off the request and is given back in full; nothing is sent.
const o4 = await sentBack({ unitId: B.id, kind: 'internet', billMonth: '2028-02', amountSen: 15900 }, 'WITHDRAWN', null);
const n4 = await scan({ ...READ, kind: 'internet', billMonth: '2028-02' });
const t4 = await REC(n4, { unitId: B.id, kind: 'internet', billMonth: '2028-02', amountSen: 16900, ownerPaid: true, replaces: o4.bill.id });
const b4 = await billOf(n4);
check('replaced by a page its owner paid: off the request, RM 169 back to the owner, nothing to pay', t4.ok && b4?.owner_paid === true && b4.payment_request_id === null && (await linesOf(b4.id)).join() === '16900' && t4.toPay.length === 0, { t4, b4 });

// The company bore the old one: it stays with the company unless the row says otherwise.
const o5 = await sentBack({ unitId: B.id, kind: 'internet', billMonth: '2028-03', amountSen: 15900, chargeTo: 'the_conts' });
const n5 = await scan({ ...READ, kind: 'internet', billMonth: '2028-03' });
const t5x = await REC(n5, { unitId: B.id, kind: 'internet', billMonth: '2028-03', amountSen: 16900, ownerPartSen: 1000, replaces: o5.bill.id });
const t5 = await REC(n5, { unitId: B.id, kind: 'internet', billMonth: '2028-03', amountSen: 16900, replaces: o5.bill.id });
check('a bill the company bore stays with the company, and takes no part of the owner', !t5x.ok && t5x.status === 409 && t5.ok && (await billOf(n5))?.charge_to === 'the_conts', { t5x, t5 });

// What stops it: each is refused with why, and the old bill stays as it was.
const refused = async (name, o, row, words) => {
  const id = await scan({ ...READ, kind: row.kind ?? 'electricity', billMonth: row.billMonth });
  const r = await REC(id, { ...row, replaces: o.bill.id });
  check(`not replaced: ${name}`, !r.ok && r.code === 'REFUSED' && words.test(r.message) && (await billOf(o.scanId))?.id === o.bill.id && (await billOf(o.scanId)).amount === o.bill.amount, r);
};
const APR = { unitId: B.id, kind: 'internet', billMonth: '2028-04' };
const o6 = await sentBack({ ...APR, amountSen: 15900, periodFrom: '2028-03-10', periodTo: '2028-04-09' });
await refused('the page is for other days', o6, { ...APR, amountSen: 16900, periodFrom: '2028-04-09', periodTo: '2028-05-09' }, /other days/);
await sql`update expenses set paid_at = '2028-04-20' where id = ${o6.bill.id}`;
await refused('it is marked as paid', o6, { ...APR, amountSen: 16900 }, /paid already/);
const MAY = { unitId: A.id, billMonth: '2028-05' };
const o7 = await sentBack({ ...MAY, amountSen: 30000, shares: [{ unitId: B.id, amountSen: 10000 }] });
await refused('it is split with another unit', o7, { ...MAY, amountSen: 33000 }, /undo the split/);
const JUN = { unitId: A.id, billMonth: '2028-06' };
const o8 = await sentBack({ ...JUN, amountSen: 30000, ownerPartSen: 3000 });
const [line8] = await sql`select id from owner_adjustments where expense_id = ${o8.bill.id}`;
await sql`insert into owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at)
  values (${randomUUID()}, '2028-06', ${A.id}, 'o2', ${sql.json({ adjustments: [{ id: line8.id }] })}, ${session.userId}, 'Check', ${now})`;
await refused("the owner's line for it is locked", o8, { ...JUN, amountSen: 33000 }, /closed owner statement/);
const JUL = { unitId: A.id, billMonth: '2028-07' };
const o9 = await sentBack({ ...JUL, amountSen: 30000 });
await sql`insert into owner_statements (id, owner_id, period_start, period_end, state, generated_at, finalised_at, created_at) values ('chk-scan-final', ${A.owner_id}, '2028-07-01', '2028-07-31', 'finalised', ${now}, ${now}, ${now})`;
await refused('its owner statement is final', o9, { ...JUL, amountSen: 33000 }, /statement is final/);

// A month whose Utilities are locked keeps its figure and the difference goes on: the bill stays in it, and it is said.
const AUG = { unitId: B.id, kind: 'internet', billMonth: '2028-08' };
const o10 = await sentBack({ ...AUG, amountSen: 15900 });
await sql`insert into owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at)
  values (${randomUUID()}, '2028-08', ${B.id}, 'utilities', ${sql.json({ costs: [{ id: o10.bill.id, amount: 15900 }] })}, ${session.userId}, 'Check', ${now})`;
const n10 = await scan({ ...READ, kind: 'internet', billMonth: '2028-08' });
const t10 = await REC(n10, { ...AUG, amountSen: 17900, replaces: o10.bill.id });
check('a locked month: the bill stays in it, and what happens to the difference is said', t10.ok && (await billOf(n10))?.deduct_month === '2028-08' && t10.notices.length === 1 && /locked/i.test(t10.notices[0]), t10);

// Two meters of a kind: with no account named, one bill of the month is replaced on its own account; two are left alone.
const SEP = { unitId: B.id, billMonth: '2028-09' };
const o11 = await sentBack({ ...SEP, accountId: meter2, amountSen: 9000 });
const n11 = await scan({ ...READ, billMonth: '2028-09' });
const t11 = await REC(n11, { ...SEP, amountSen: 9500, replaces: o11.bill.id });
check('no account named: the one bill of the month is replaced, on the account it is on', t11.ok && (await billOf(n11))?.reference === '220011889922', { t11, b: await billOf(n11) });
const OCT = { unitId: B.id, billMonth: '2028-10' };
const o12 = await sentBack({ ...OCT, accountId: meter1, amountSen: 9000 });
await REC(await scan({ ...READ, billMonth: '2028-10' }), { ...OCT, accountId: meter2, amountSen: 8000 });
const n12 = await scan({ ...READ, billMonth: '2028-10' });
const t12 = await REC(n12, { ...OCT, amountSen: 9500, replaces: o12.bill.id });
check('no account named and two bills in the month: refused, as either could be meant', !t12.ok && t12.code === 'ALREADY_RECORDED' && t12.replaces === null, t12);
const both = await M.recordScannedBills(env, session, BATCH, [n12, await scan(READ)].map((scanId, i) => ({ scanId, kind: 'electricity', ...OCT, accountId: i ? meter1 : null, amountSen: 9500, replaces: o12.bill.id })));
check('two pages for the same old bill are refused', !both.ok && both.status === 422, both);
finance.close();

await sql.end();
db.kill();
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
