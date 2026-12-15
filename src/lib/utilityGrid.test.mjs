// node --test src/lib/utilityGrid.test.mjs (npm test). The utility listing's rules (plan 2026-10-28-utility-listing.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billState, buildCells, buildRequestCells, cellParts, months, notAdded, reportMonths, requestState, unitAverages, unusual } from './utilityGrid.ts';

let n = 0;
const bill = (o) => ({ id: `b${++n}`, unitId: 'u1', kind: 'electricity', billMonth: '2026-09', deductMonth: o.billMonth ?? '2026-09', amount: 1000,
  chargeTo: 'owner', recordOnly: false, final: false, receiptId: null, reference: null, rolled: false, ...o });

test('the four states of a bill', () => {
  assert.equal(billState(bill({ final: true })), 'charged');
  assert.equal(billState(bill({ final: false })), 'pending');
  assert.equal(billState(bill({ chargeTo: 'company' })), 'company');
  assert.equal(billState(bill({ recordOnly: true, final: true })), 'record');
});
test('a bill on an owner report is charged, also when its month was paid outside the system (chew, 1 Dec 2026)', () => {
  // October 2026 was paid from the owner workbook: its statement is not final, yet the bill is on that report.
  assert.equal(billState(bill({ billMonth: '2026-10', deductMonth: '2026-10', final: false, reported: true })), 'charged');
  assert.equal(billState(bill({ billMonth: '2026-10', deductMonth: '2026-11', final: false, reported: false })), 'pending');
  // An answer from before `reported` goes by the final statement.
  assert.equal(billState(bill({ final: true })), 'charged');
});
test('a cell not charged yet names the owner reports its bills go on', () => {
  const late = bill({ billMonth: '2026-10', deductMonth: '2026-11', rolled: true, reported: false });
  const paid = bill({ billMonth: '2026-10', deductMonth: '2026-10', reported: true });
  const cell = buildCells([paid, late]).get('u1|electricity|2026-10');
  assert.equal(cell.state, 'pending');
  assert.deepEqual(reportMonths(cell), ['2026-11']);
  assert.deepEqual(reportMonths(buildCells([paid]).get('u1|electricity|2026-10')), []);
  const two = buildCells([bill({ deductMonth: '2026-12' }), bill({ deductMonth: '2026-11' }), bill({ deductMonth: '2026-11' })]).get('u1|electricity|2026-09');
  assert.deepEqual(reportMonths(two), ['2026-11', '2026-12']);
});
test('a late bill sits in its bill month, coloured by its deduction month', () => {
  const b = bill({ billMonth: '2026-09', deductMonth: '2026-10', rolled: true, final: false });
  const c = buildCells([b]).get('u1|electricity|2026-09');
  assert.equal(c.state, 'pending'); assert.equal(c.amount, 1000);
  assert.equal(buildCells([b]).get('u1|electricity|2026-10'), undefined);
});
test('a cell with several bills shows the first of: not charged yet, charged, company pays', () => {
  const cells = buildCells([bill({ final: true }), bill({ final: false }), bill({ kind: 'water', final: true }), bill({ kind: 'water', chargeTo: 'company' })]);
  assert.equal(cells.get('u1|electricity|2026-09').state, 'pending');
  assert.equal(cells.get('u1|electricity|2026-09').amount, 2000);
  assert.equal(cells.get('u1|water|2026-09').state, 'charged');
});
test('a record-only bill is listed but not added where its month has another bill of its kind (chew, 3 Dec 2026)', () => {
  // MK2-09-15, November 2026: the IWK bill of RM 133.00 is kept for the record (RM 106.40 of it, arrears, was charged in
  // October from the owner workbook) and RM 26.60 is November's charge. The cell showed RM 159.60.
  const kept = bill({ kind: 'sewerage', billMonth: '2026-11', deductMonth: '2026-11', amount: 13300, recordOnly: true });
  const charge = bill({ kind: 'sewerage', billMonth: '2026-11', deductMonth: '2026-11', amount: 2660 });
  const power = bill({ billMonth: '2026-11', deductMonth: '2026-11', amount: 50260 });
  const cells = buildCells([kept, charge, power]);
  const iwk = cells.get('u1|sewerage|2026-11');
  assert.equal(iwk.amount, 2660); assert.equal(iwk.state, 'pending');
  assert.deepEqual(iwk.bills.map(b => b.id), [kept.id, charge.id]);
  assert.deepEqual(notAdded(iwk).map(b => b.id), [kept.id]);
  const total = cells.get('u1|total|2026-11');
  assert.equal(total.amount, 52920);
  assert.deepEqual(notAdded(total).map(b => b.id), [kept.id]);
  assert.deepEqual(notAdded(cells.get('u1|electricity|2026-11')), []);
});
test('a record-only bill alone in its month still counts', () => {
  const kept = bill({ kind: 'water', recordOnly: true, amount: 5745 });
  const cells = buildCells([kept, bill({ amount: 1000 })]);
  const water = cells.get('u1|water|2026-09');
  assert.equal(water.amount, 5745); assert.equal(water.state, 'record');
  assert.deepEqual(notAdded(water), []);
  assert.equal(cells.get('u1|total|2026-09').amount, 6745);
  // Two record-only bills of one month both count.
  assert.equal(buildCells([kept, bill({ kind: 'water', recordOnly: true, amount: 255 })]).get('u1|water|2026-09').amount, 6000);
});
test('a record-only bill does not colour a cell it is not added to', () => {
  const cells = buildCells([bill({ kind: 'water', recordOnly: true }), bill({ kind: 'water', chargeTo: 'company', amount: 500 })]);
  assert.equal(cells.get('u1|water|2026-09').state, 'company');
  assert.equal(cells.get('u1|water|2026-09').amount, 500);
});
test('by payment request, a record-only bill on a live request still counts, at what the request pays', () => {
  const kept = bill({ kind: 'sewerage', billMonth: '2026-11', recordOnly: true, amount: 13300,
    request: { id: 'r1', no: 'PRQ-2611-376', status: 'SUBMITTED', month: '2026-11', amount: 13300 } });
  const charge = bill({ kind: 'sewerage', billMonth: '2026-11', amount: 2660 });
  const cell = buildRequestCells([kept, charge]).get('u1|sewerage|2026-11');
  assert.equal(cell.amount, 13300); assert.equal(cell.state, 'waiting');
  assert.deepEqual(cell.bills.map(b => b.id), [kept.id]);
});
test('the total cell adds every kind and has no state', () => {
  const t = buildCells([bill({ amount: 500 }), bill({ kind: 'internet', amount: 10494 })]).get('u1|total|2026-09');
  assert.equal(t.amount, 10994); assert.equal(t.state, null);
});
test('months run newest first', () => {
  const m = months('2026-01', '2026-10');
  assert.equal(m.length, 10); assert.equal(m[0], '2026-10'); assert.equal(m[9], '2026-01');
  assert.deepEqual(months('2025-12', '2026-01'), ['2026-01', '2025-12']);
});
test('average per month counts only months with a bill', () => {
  const cells = buildCells([bill({ billMonth: '2026-07', amount: 300 }), bill({ billMonth: '2026-08', amount: 600 }), bill({ billMonth: '2026-10', amount: 900 })]);
  const a = unitAverages(cells, 'u1', months('2026-07', '2026-10'), {});
  assert.equal(a.perMonth, 600); assert.equal(a.perNight, null);
});
test('average per night leaves out months with no nights', () => {
  const cells = buildCells([bill({ billMonth: '2026-08', amount: 600 }), bill({ billMonth: '2026-09', amount: 900 })]);
  const a = unitAverages(cells, 'u1', months('2026-08', '2026-09'), { '2026-08': 0, '2026-09': 30 });
  assert.equal(a.perNight, 30);
});
test('no bills: both averages are empty', () => assert.deepEqual(unitAverages(new Map(), 'u1', months('2026-08', '2026-09'), {}), { perMonth: null, perNight: null }));

const steady = (last) => [bill({ billMonth: '2026-06', amount: 100 }), bill({ billMonth: '2026-07', amount: 100 }), bill({ billMonth: '2026-08', amount: 100 }), bill({ billMonth: '2026-09', amount: last })];
const unusualOf = (bills) => unusual(buildCells(bills), ['u1'], months('2026-06', '2026-09'), { u1: { '2026-09': 20, '2026-06': 10, '2026-07': 10, '2026-08': 10 } });
test('a bill more than 50 % above or below the previous three months is unusual', () => {
  const up = unusualOf(steady(151));
  assert.equal(up.length, 1); assert.equal(up[0].month, '2026-09'); assert.equal(up[0].changePct, 51); assert.equal(up[0].baseline, 100);
  assert.equal(up[0].nights, 20); assert.equal(up[0].baselineNights, 10);
  assert.equal(unusualOf(steady(150)).length, 0);
  assert.equal(unusualOf(steady(149)).length, 0);
  assert.equal(unusualOf(steady(49))[0].changePct, -51);
});
test('a month is judged only when two of the previous three months have a bill', () => {
  assert.equal(unusualOf([bill({ billMonth: '2026-08', amount: 100 }), bill({ billMonth: '2026-09', amount: 900 })]).length, 0);
  assert.equal(unusualOf([bill({ billMonth: '2026-07', amount: 100 }), bill({ billMonth: '2026-08', amount: 100 }), bill({ billMonth: '2026-09', amount: 900 })]).length, 1);
});
test('unusual rows are sorted by the size of the change', () => {
  const rows = unusual(buildCells([...steady(400), ...steady(20).map(b => ({ ...b, kind: 'water' }))]), ['u1'], months('2026-06', '2026-09'), {});
  assert.deepEqual(rows.map(r => r.kind), ['electricity', 'water']);
});
test('the first month shown is compared with the three months before the range', () => {
  const rows = unusual(buildCells(steady(300)), ['u1'], months('2026-09', '2026-09'), {});
  assert.equal(rows.length, 1); assert.equal(rows[0].baseline, 100);
});

// The "By payment request" view (chew, 5 Nov 2026; SOP 3.10): a bill sits in the month its payment request was made.
const req = (o, b = {}) => bill({ ...b, request: { id: 'r1', no: 'PRQ-2610-001', status: 'SUBMITTED', month: '2026-10', ...o } });
test('a request is waiting, part paid or paid; rejected and withdrawn ones do not count', () => {
  assert.equal(requestState('SUBMITTED'), 'waiting');
  assert.equal(requestState('PART_PAID'), 'part_paid');
  assert.equal(requestState('PAID'), 'paid');
  assert.equal(requestState('CLOSED'), 'paid');
  assert.equal(requestState('REJECTED'), null);
  assert.equal(requestState('WITHDRAWN'), null);
});
test('a September bill requested in October sits in October, coloured by its request', () => {
  const cells = buildRequestCells([req({ status: 'PART_PAID' })]);
  assert.equal(cells.get('u1|electricity|2026-09'), undefined);
  assert.equal(cells.get('u1|electricity|2026-10').state, 'part_paid');
  assert.equal(cells.get('u1|electricity|2026-10').amount, 1000);
  assert.equal(cells.get('u1|total|2026-10').amount, 1000);
});
test('bills with no request, or on a rejected or withdrawn one, are left out', () => {
  const cells = buildRequestCells([bill({}), req({ status: 'REJECTED' }), req({ status: 'WITHDRAWN' })]);
  assert.equal(cells.size, 0);
});
test('a cell with several requests shows the first of: waiting, part paid, paid', () => {
  const cells = buildRequestCells([req({ status: 'PAID' }), req({ status: 'SUBMITTED', id: 'r2' }), req({ status: 'PAID' }, { kind: 'water' }), req({ status: 'PART_PAID' }, { kind: 'water' })]);
  assert.equal(cells.get('u1|electricity|2026-10').state, 'waiting');
  assert.equal(cells.get('u1|electricity|2026-10').amount, 2000);
  assert.equal(cells.get('u1|water|2026-10').state, 'part_paid');
});
test('by payment request a cell shows what was asked for: the whole bill of a bill split at the contract start', () => {
  const split = req({ amount: 31000 }, { amount: 4000 });
  assert.equal(buildRequestCells([split]).get('u1|electricity|2026-10').amount, 31000);
  assert.equal(buildCells([split]).get('u1|electricity|2026-09').amount, 4000);
});

// Requests sent back (chew, 13 Nov 2026; SOP 3.10): each withdrawn or rejected request once, with why, its bills and the
// total it will ask for when sent again; requests still with finance are not listed.
test('requests sent back: one each, with the reason, who, the bills and their total, newest request number first', async () => {
  const { sentBack } = await import('./utilityGrid.ts');
  const req = (id, no, status, extra = {}) => ({ id, no, status, month: '2026-11', ...extra });
  const bills = [
    bill({ request: req('r1', 'PRQ-2611-0003', 'REJECTED', { amount: 7100, reason: 'Wrong amount', decidedBy: 'Chew' }) }),
    bill({ unitId: 'u2', request: req('r1', 'PRQ-2611-0003', 'REJECTED', { amount: 4510, reason: 'Wrong amount', decidedBy: 'Chew' }) }),
    bill({ request: req('r2', 'PRQ-2611-0007', 'WITHDRAWN', { amount: 1500 }) }),
    bill({ request: req('r3', 'PRQ-2611-0009', 'SUBMITTED', { amount: 900 }) }),
    bill({}),
  ];
  const out = sentBack(bills);
  assert.deepEqual(out.map(g => g.no), ['PRQ-2611-0007', 'PRQ-2611-0003']);
  const r1 = out.find(g => g.id === 'r1');
  assert.equal(r1.status, 'REJECTED');
  assert.equal(r1.reason, 'Wrong amount');
  assert.equal(r1.decidedBy, 'Chew');
  assert.equal(r1.bills.length, 2);
  assert.equal(r1.amount, 11610);
  assert.equal(out.find(g => g.id === 'r2').reason, null);
});

// A cell's bills told apart (chew, 4 Dec 2026): B-04-11's October water, RM 42.13 charged in October from the owner
// workbook and RM 15.32 scanned late, owner paid, on the November statement, showed RM 57.45 "Not charged yet".
test("a cell with a charged bill and a late one shows each, the late one with the month that deducts it", () => {
  const workbook = bill({ kind: 'water', billMonth: '2026-10', deductMonth: '2026-10', amount: 4213, reported: true });
  const late = bill({ kind: 'water', billMonth: '2026-10', deductMonth: '2026-11', amount: 1532, rolled: true, ownerPaid: true, reported: false });
  const cell = buildCells([late, workbook]).get('u1|water|2026-10');
  assert.equal(cell.amount, 5745);
  assert.deepEqual(cellParts(cell), [
    { state: 'charged', amount: 4213, deductMonth: null, late: false },
    { state: 'pending', amount: 1532, deductMonth: '2026-11', late: true },
  ]);
});
test('a cell whose bills are in one state, on one statement, is not told apart', () => {
  assert.deepEqual(cellParts(buildCells([bill({ final: true }), bill({ final: true, deductMonth: '2026-10', rolled: true })]).get('u1|electricity|2026-09')), []);
  assert.deepEqual(cellParts(buildCells([bill({}), bill({})]).get('u1|electricity|2026-09')), []);
  assert.deepEqual(cellParts(buildCells([bill({})]).get('u1|electricity|2026-09')), []);
});
test('bills not charged yet on two statements are told apart, the later one late', () => {
  const parts = cellParts(buildCells([bill({ amount: 700, deductMonth: '2026-10', rolled: true }), bill({ amount: 300 })]).get('u1|electricity|2026-09'));
  assert.deepEqual(parts, [
    { state: 'pending', amount: 300, deductMonth: '2026-09', late: false },
    { state: 'pending', amount: 700, deductMonth: '2026-10', late: true },
  ]);
});
test('a record-only bill the cell does not add is not a part of it', () => {
  const cell = buildCells([bill({ recordOnly: true, final: true, amount: 13300 }), bill({ amount: 2660 })]).get('u1|electricity|2026-09');
  assert.equal(cell.amount, 2660);
  assert.deepEqual(cellParts(cell), []);
  const company = cellParts(buildCells([bill({ chargeTo: 'company', amount: 500 }), bill({ amount: 2660 })]).get('u1|electricity|2026-09'));
  assert.deepEqual(company.map(p => [p.state, p.amount]), [['pending', 2660], ['company', 500]]);
});
