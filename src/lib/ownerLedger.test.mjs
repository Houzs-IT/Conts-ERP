// node --test src/lib/ownerLedger.test.mjs (npm test). What a month's statements owe owners, as Property OS sends it to
// the books (functions/_lib/ownerLedger.ts ownersMonthOf; chew, 21 and 22 Dec 2026), and what the Unit report says about
// how it stands there and which units can be ticked as paid (ownersInBooks.ts). The reads and the calls are in
// scripts/api-checks/owner-ledger.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { mayChangeOwnerBills, ownersMonthOf } = await import('../../functions/_lib/ownerLedger.ts');
const { booksNotes, ownVoucher, paidNotice, paidText, payProblem, rowLines, standingText, toRecord, unpaidLines, vouchersToMake } = await import('./ownersInBooks.ts');

const unit = (statementId, unitId, payout, more = {}) => ({ statementId, state: 'finalised', unitId, model: 'management', payout, ours: 0, ...more });
const o2 = (statementId, unitId, amountSen, more = {}) => ({ statementId, unitId, id: `o2-${unitId}-${amountSen}`, amountSen, text: 'A repair', bill: null, late: false, carried: false, ...more });
const month = (units, o2s = [], f = {}) => ownersMonthOf('2026-11', units, o2s, { mainOf: new Map(), managed: new Map(), managedLines: [], leases: new Map(), rentOut: new Map(), ...f });

test('a line for each unit of a final statement: a share, or a rent, with its O2', () => {
  const m = month([unit('s1', 'u1', 71100), unit('s2', 'u2', 82200, { model: 'long_term' }), unit('s3', 'u3', 9300, { model: null })], [o2('s1', 'u1', -4400), o2('s1', 'u1', 0)]);
  assert.deepEqual(m.lines.map(l => [l.kind, l.statementId, l.unitId, l.payoutSen, l.o2.map(x => [x.id, x.amountSen])]), [
    ['PS', 's1', 'u1', 71100, [['o2-u1--4400', -4400]]], ['LT', 's2', 'u2', 82200, []], ['PS', 's3', 'u3', 9300, []],
  ]);
  assert.deepEqual([m.waitingStatements, m.waitingUnits, m.leftOff], [[], [], []]);
});

test('a draft waits: its units are named, not owed', () => {
  const m = month([unit('s1', 'u1', 71100), unit('s2', 'u2', 82200, { state: 'provisional' })]);
  assert.deepEqual(m.lines.map(l => l.unitId), ['u1']);
  assert.deepEqual([m.waitingStatements, m.waitingUnits], [['s2'], ['u2']]);
});

test("a second listing counts under its main one on the same statement, with its O2; under another contract kind it stays", () => {
  const mainOf = new Map([['u1b', 'u1']]);
  const one = month([unit('s1', 'u1', 71100), unit('s1', 'u1b', 5500)], [o2('s1', 'u1b', 1300)], { mainOf });
  assert.deepEqual(one.lines.map(l => [l.unitId, l.payoutSen, l.o2.length]), [['u1', 76600, 1]]);
  const two = month([unit('s1', 'u1', 71100, { model: 'long_term' }), unit('s1', 'u1b', 5500)], [], { mainOf });
  assert.deepEqual(two.lines.map(l => [l.kind, l.unitId, l.payoutSen]), [['LT', 'u1', 71100], ['PS', 'u1b', 5500]]);
  assert.deepEqual(month([unit('s1', 'u1b', 5500)], [], { mainOf }).lines.map(l => l.unitId), ['u1b']);
});

test("a unit rented to let on: its rent, on no statement of its own, goes with the month's first final one", () => {
  const leases = new Map([['r1', 271300], ['r2', 0]]);
  assert.deepEqual(month([unit('s1', 'u1', 71100)], [], { leases }).lines.map(l => [l.kind, l.statementId, l.unitId, l.payoutSen]),
    [['PS', 's1', 'u1', 71100], ['LT', null, 'r1', 271300]]);
  const waiting = month([unit('s1', 'u1', 71100, { state: 'provisional' })], [], { leases });
  assert.deepEqual([waiting.lines, waiting.waitingUnits], [[], ['u1', 'r1']]);
});

test("its tenant's rent is income in the month once its unit is final, or the month has a final one when it is on none", () => {
  const rentOut = new Map([['r1', 284500], ['r2', 0]]);
  const rents = units => { const m = month(units, [], { rentOut }); return [m.rents, m.waitingUnits]; };
  assert.deepEqual(rents([unit('s1', 'u1', 71100)]), [[{ unitId: 'r1', amountSen: 284500 }], []]);
  assert.deepEqual(rents([unit('s1', 'u1', 71100, { state: 'provisional' })]), [[], ['u1', 'r1']]);
  assert.deepEqual(rents([unit('s1', 'u1', 71100), unit('s9', 'r1', -12500, { model: 'master_lease', state: 'provisional' })]), [[], ['r1']]);
  assert.deepEqual(rents([unit('s9', 'r1', -12500, { model: 'master_lease' })]), [[{ unitId: 'r1', amountSen: 284500 }], []]);
});

test('with O2 it is on a statement, without the rent: both make its line, and a draft of it waits', () => {
  const leases = new Map([['r1', 271300]]), onStatement = state => unit('s9', 'r1', -12500, { model: 'master_lease', state });
  assert.deepEqual(month([onStatement('sent')], [o2('s9', 'r1', -12500)], { leases }).lines.map(l => [l.kind, l.statementId, l.payoutSen, l.o2.length]), [['LT', 's9', 258800, 1]]);
  const waiting = month([unit('s1', 'u1', 71100), onStatement('provisional')], [], { leases });
  assert.deepEqual([waiting.lines.map(l => l.unitId), waiting.waitingUnits], [['u1'], ['r1']]);
});

test('below zero is not a bill; one at zero is on it only with O2', () => {
  const m = month([unit('s1', 'u1', -2700), unit('s3', 'u3', 0), unit('s4', 'u4', 0)], [o2('s4', 'u4', -600)]);
  assert.deepEqual(m.leftOff, [{ unitId: 'u1', why: 'below_zero', payoutSen: -2700 }]);
  assert.deepEqual(m.lines.map(l => [l.unitId, l.payoutSen]), [['u4', 0]]);
});

/* chew agreed, 22 Dec 2026: the rent of a unit we only manage is its owner's money, and only our fee on it is income. */
const onIt = (statementId, unitId, kind, amountSen, more = {}) => ({ statementId, unitId, rent: false, kind, amountSen, text: kind, ...more });
const rentOf = (statementId, unitId) => onIt(statementId, unitId, 'long_term_rent', 91000, { rent: true });

test('a unit we only manage is on neither bill: our fee, every bill we paid for it, and its O2', () => {
  const managed = new Map([['m1', { let: true, tenantPays: ['electricity'] }]]);
  const lines = [rentOf('s1', 'm1'), onIt('s1', 'm1', 'internet', 2100), onIt(null, 'm1', 'electricity', 3300), onIt('s1', 'm1', 'water', 0), onIt(null, 'other', 'water', 700)];
  const m = month([unit('s1', 'm1', 79800, { ours: 9100 }), unit('s2', 'u1', 71100, { ours: 23700 })], [o2('s1', 'm1', -400)], { managed, managedLines: lines });
  assert.deepEqual(m.managed.map(({ o2: its, ...x }) => [x, its.map(i => i.amountSen)]), [
    [{ unitId: 'm1', feeSen: 9100, tenantPays: ['electricity'], bills: [{ kind: 'internet', amountSen: 2100, text: 'internet' }, { kind: 'electricity', amountSen: 3300, text: 'electricity' }] }, [-400]],
  ]);
  assert.deepEqual([m.lines.map(l => l.unitId), m.leftOff], [['u1'], []]);
});

test('its draft waits; made final before its rent or our fee was on it, it is left off, and one its contract does not cover is not', () => {
  const managed = new Map([['m1', { let: true, tenantPays: [] }]]), lines = [onIt('s1', 'm1', 'internet', 2100)];
  const waiting = month([unit('s1', 'm1', 0, { state: 'provisional' })], [], { managed, managedLines: lines });
  assert.deepEqual([waiting.managed, waiting.waitingUnits, waiting.leftOff], [[], ['m1'], []]);
  const bare = month([unit('s1', 'm1', -2100)], [], { managed, managedLines: lines });
  assert.deepEqual([bare.managed, bare.leftOff], [[], [{ unitId: 'm1', why: 'without_rent', payoutSen: -2100 }]]);
  const over = month([unit('s1', 'm1', -2100)], [], { managed: new Map([['m1', { let: false, tenantPays: [] }]]), managedLines: lines });
  assert.deepEqual([over.managed.map(x => [x.feeSen, x.bills.length]), over.leftOff], [[[0, 1]], []]);
});

test('on two final statements, or let under two listings, it is one unit, and a bill on neither statement goes once', () => {
  const managed = new Map(['m1', 'm1b'].map(id => [id, { let: true, tenantPays: ['water'] }]));
  const lines = [rentOf('s1', 'm1'), rentOf('s2', 'm1'), rentOf('s2', 'm1b'), onIt(null, 'm1', 'water', 500), onIt(null, 'm1b', 'water', 60)];
  const units = [unit('s1', 'm1', 100, { ours: 10 }), unit('s2', 'm1', 200, { ours: 20 }), unit('s2', 'm1b', 300, { ours: 30 })];
  const sent = f => month(units, [], { managed, managedLines: lines, ...f }).managed.map(x => [x.unitId, x.feeSen, x.bills.map(b => b.amountSen)]);
  assert.deepEqual(sent({}), [['m1', 30, [500]], ['m1b', 30, [60]]]);
  assert.deepEqual(sent({ mainOf: new Map([['m1b', 'm1']]) }), [['m1', 60, [500, 60]]]);
  const half = month([unit('s1', 'm1', 100, { ours: 10 }), unit('s1', 'u1b', 5500)], [], { managed, managedLines: lines, mainOf: new Map([['u1b', 'm1']]) });
  assert.deepEqual([half.managed.map(x => x.unitId), half.lines.map(l => [l.unitId, l.payoutSen])], [['m1'], [['u1b', 5500]]]);
});

test('a unit that was short is at zero, with what it moved on among its O2', () => {
  const m = month([unit('s1', 'u1', 0), unit('s1', 'u2', 53400)], [o2('s1', 'u1', -4400), o2('s1', 'u1', 9100, { id: null, carried: true }), o2('s1', 'u1', 2300, { id: null, carried: true }), o2('s1', 'u2', -2300, { id: null, carried: true })]);
  assert.deepEqual(m.lines.map(l => [l.unitId, l.payoutSen, l.o2.map(x => [x.amountSen, x.carried])]), [
    ['u1', 0, [[-4400, false], [9100, true], [2300, true]]], ['u2', 53400, [[-2300, true]]],
  ]);
  assert.deepEqual(m.leftOff, []);
});

test('the writes that may change a bill an owner paid for us', () => {
  assert.deepEqual(['/api/expenses/utilities', '/api/approvals/a1', '/api/owners/o1/adjustments/x'].map(mayChangeOwnerBills), [true, true, true]);
  assert.deepEqual(['/api/owner/statements', '/api/statements/finalise', '/api/owner-close/lock'].map(mayChangeOwnerBills), [false, false, false]);
});

const standing = (kind, state, more = {}) => ({ kind, ref: `${kind} NOV26`, state, invoice: { id: 'i1', no: 'AP-1', totalSen: 71100, paidSen: 0, units: 1 }, units: 1, totalSen: 71100, message: null, ...more });
const books = more => ({ month: '2026-11', kinds: [], billsLeft: 0, waiting: 0, leftOff: [], ...more });

test('how a kind stands, in words', () => {
  const text = (state, more) => { const t = standingText(standing('PS', state, more)); return t && [t.ok, t.how]; };
  assert.equal(standingText(standing('PS', 'recorded')).what, 'Profit sharing PS NOV26: RM 711.00 for 1 unit');
  assert.deepEqual(text('recorded'), [true, 'not paid yet']);
  assert.deepEqual(text('recorded', { invoice: { id: 'i1', no: 'AP-1', totalSen: 71100, paidSen: 23700, units: 1 } }), [true, 'RM 237.00 paid']);
  assert.deepEqual(text('missing', { invoice: null }), [false, 'not in the books yet']);
  assert.deepEqual(text('changed', { totalSen: 83700 }), [false, 'the books have RM 711.00']);
  assert.deepEqual(text('changed'), [false, 'changed since it was recorded']);
  assert.deepEqual(text('refused', { message: 'RM 711.00 of it is paid.' }), [false, 'RM 711.00 of it is paid.']);
  assert.equal(standingText(standing('LT', 'none')), null);
});

test('the units we only manage are an entry, not a bill: what is ours is income, or still to go in', () => {
  const text = state => { const t = standingText(standing('LM', state, { invoice: null, units: 2, totalSen: 18200 })); return [t.what, t.how, t.ok]; };
  assert.deepEqual(text('recorded'), ['Listing management LM NOV26: RM 182.00 for 2 units', 'counted as income', true]);
  assert.deepEqual([text('missing')[1], text('changed')[1]], ['not in the books yet', 'changed since it was recorded']);
});

test("the tenants' rent of the units we rent to let on is an entry, not a bill: income, or still to go in", () => {
  const text = (state, more = {}) => { const t = standingText(standing('R2R', state, { invoice: null, units: 2, totalSen: 276000, ...more })); return t && [t.what, t.how, t.ok]; };
  assert.deepEqual(text('recorded'), ["Tenants' rent R2R NOV26: RM 2,760.00 for 2 units", 'counted as income', true]);
  assert.deepEqual([text('missing')[1], text('changed')[1], text('none')], ['not in the books yet', 'changed since it was recorded', null]);
  assert.equal(toRecord(books({ kinds: [standing('PS', 'recorded'), standing('R2R', 'missing')] })), true);
});

test('stays paid in another month are an entry too: what the month was given by the nights, or what was taken out of it', () => {
  const text = (state, totalSen = 41300) => { const t = standingText(standing('STAY', state, { invoice: null, units: 2, totalSen })); return t && [t.what, t.how, t.ok]; };
  assert.deepEqual(text('recorded'), ['Stays paid in another month STAY NOV26: RM 413.00 for 2 units', "added to the month's income, by the nights stayed", true]);
  assert.deepEqual(text('recorded', -41300), ['Stays paid in another month STAY NOV26: RM 413.00 for 2 units', "taken out of the month's income, by the nights stayed", true]);
  assert.deepEqual([text('missing')[1], text('changed')[1], text('none')], ['not in the books yet', 'changed since it was recorded', null]);
  assert.equal(toRecord(books({ kinds: [standing('PS', 'recorded'), standing('STAY', 'missing')] })), true);
});

test('what is still to record, and what else to know', () => {
  assert.equal(toRecord(books({ kinds: [standing('PS', 'recorded'), standing('LT', 'none')] })), false);
  assert.equal(toRecord(books({ kinds: [standing('PS', 'changed')] })), true);
  assert.equal(toRecord(books({ billsLeft: 1 })), true);
  assert.deepEqual(booksNotes(books({}), String), []);
  assert.deepEqual(booksNotes(books({ billsLeft: 2, waiting: 1, leftOff: [{ unitId: 'u1', why: 'below_zero', payoutSen: -1 }, { unitId: 'u2', why: 'without_rent', payoutSen: -1 }] }), id => id.toUpperCase()), [
    '2 bills owners paid for us are not in the books yet.', '1 statement is still a draft, and goes in once final.',
    "Nothing is owed on U1: the owner's payout is below zero. Made final again, what is short is deducted next month.", 'U2: made final before the rent or the operator share was on the statement, so not in the books. Unlock the final and the income, then lock it and make it final again.',
  ]);
});

const owed = (unitId, sen, more = {}) => ({ kind: 'PS', statementId: 's1', unitId, sen, dueSen: sen, paidBy: null, ...more });
const by = (no, posted = true) => ({ no, on: '2026-12-09', posted });

test("a row's lines are its unit's, and every listing's of a unit let under two; a line of nothing is no payment", () => {
  const units = [owed('u1', 71100), owed('u1b', 5500, { kind: 'LT' }), owed('u2', 0), owed('u3', null, { dueSen: 8200 })];
  assert.deepEqual(rowLines({ unitId: 'u1' }, units).map(l => l.unitId), ['u1']);
  assert.deepEqual(rowLines({ unitId: 'u1', unitIds: ['u1', 'u1b'] }, units).map(l => l.unitId), ['u1', 'u1b']);
  assert.deepEqual([rowLines({ unitId: 'u2' }, units), rowLines({ unitId: 'u3' }, units).length], [[], 1]);
});

test('why a unit cannot be ticked as paid, or that it can', () => {
  const why = (lines, more = {}) => payProblem(lines, { final: true, ...more });
  assert.equal(why([owed('u1', 71100)]), null);
  assert.equal(why([owed('u1', 71100), owed('u1b', 5500, { paidBy: by('TC-HPV-2612-901') })]), null); // the rest of it
  assert.equal(why([owed('u1', 71100, { paidBy: by('TC-HPV-2612-901') })]), 'Paid 09/12, TC-HPV-2612-901');
  assert.equal(why([owed('u1', 71100, { paidBy: by('TC-HPV-2612-902', false) })]), 'TC-HPV-2612-902 waits to be approved');
  assert.match(why([owed('u1', null, { dueSen: 71100 })]), /^Not in the books yet/);
  assert.match(why([owed('u1', 71100, { dueSen: 70000 })]), /^Changed since it was recorded/);
  assert.equal(why([owed('u1', 71100, { dueSen: null })]), 'The statement is not final yet'); // unlocked since
  assert.equal(why([], { final: false }), 'The statement is not final yet');
  assert.equal(why([]), 'Nothing is owed for this month');
  assert.equal(why([], { ownVoucher: 'Paid another way' }), 'Paid another way');
  assert.equal(why([owed('u1', 71100)], { ownVoucher: 'Paid another way' }), null); // the bills have it
});

test('a unit we only manage and let by the month has a voucher of its own; one with nothing to pay needs none', () => {
  const own = (group, contract, payout = 100) => !!ownVoucher({ group, contract, payout });
  assert.deepEqual([own('MANAGE', 'LT'), own('MANAGE', 'LT', 0), own('MANAGE', 'PS'), own('LT', 'LT'), own('RTR', 'LT'), own('PS', 'PS')], [true, false, false, false, false, false]);
});

test('the Paid column in words: the day and the voucher, or what is still to be paid', () => {
  assert.equal(paidText([]), '');
  assert.equal(paidText([owed('u1', 71100)]), 'Not paid');
  assert.equal(paidText([owed('u1', 71100, { paidBy: by('TC-HPV-2612-901') }), owed('u1b', 5500, { kind: 'LT' })]), 'Paid 09/12, TC-HPV-2612-901; RM 55.00 not paid');
  const both = [owed('u1', 71100, { paidBy: by('TC-HPV-2612-901') }), owed('u1b', 5500, { paidBy: by('TC-HPV-2612-901') })];
  assert.deepEqual([paidText(both), unpaidLines(both)], ['Paid 09/12, TC-HPV-2612-901', []]);
});

test('one voucher for the ticked units; shares and rents are two', () => {
  const kinds = [standing('PS', 'recorded'), standing('LT', 'recorded')];
  assert.deepEqual(vouchersToMake([owed('u1', 71100), owed('u2', 8200)], kinds), [{ kind: 'PS', what: 'Profit sharing PS NOV26', units: 2, sen: 79300 }]);
  assert.deepEqual(vouchersToMake([owed('u3', 5500, { kind: 'LT' }), owed('u1', 71100)], kinds).map(v => [v.kind, v.units, v.sen]), [['PS', 1, 71100], ['LT', 1, 5500]]);
  assert.deepEqual(vouchersToMake([], kinds), []);
});

test('what Paid did: done, waiting for approval, or made but not in the ledger', () => {
  const voucher = (more = {}) => ({ kind: 'PS', ref: 'PS NOV26', id: 'v1', pvNumber: 'TC-HPV-2612-901', units: 2, totalSen: 79300, posted: true, problem: null, ...more });
  const notice = (...vouchers) => paidNotice({ month: '2026-11', vouchers }, '2026-12-09');
  assert.deepEqual(notice(voucher()), { ok: true, title: '2 units paid on 09/12/2026.', body: 'TC-HPV-2612-901: PS NOV26, 2 units, RM 793.00.' });
  const waits = notice(voucher({ posted: false }));
  assert.deepEqual([waits.ok, waits.title], [false, '2 units recorded, not finished.']);
  assert.match(waits.body, /TC-HPV-2612-901 waits to be approved\.$/);
  assert.match(notice(voucher(), voucher({ pvNumber: 'TC-HPV-2612-902', posted: false, problem: 'The account is closed' })).body,
    /TC-HPV-2612-902 is not in the ledger yet: The account is closed\. Open it/);
  const half = notice(voucher({ problem: 'Its bill could not be marked paid.' }));
  assert.equal(half.ok, false);
  assert.match(half.body, /TC-HPV-2612-901 is in the ledger, but not finished: Its bill could not be marked paid\. Open it/);
});
