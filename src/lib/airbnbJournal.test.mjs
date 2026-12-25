// node --experimental-strip-types --test src/lib/airbnbJournal.test.mjs. The journal entry for one Airbnb payout
// (finance, 18 Dec 2026): Dr bank, one line per booking, money taken back on the other side, only once settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalFor, keyOf, shareByNights, DEFAULT_JOURNAL_ACCOUNTS } from '../../functions/_lib/airbnbJournal.ts';

const part = (o) => ({
  id: o.id, type: o.type ?? 'Reservation', code: o.code ?? null, guest: o.guest ?? null, listing: null, details: o.details ?? null, units: [],
  rule: null, kind: o.kind ?? 'stay', incomeKind: o.incomeKind ?? null, typeId: o.typeId ?? null, subTypeId: o.subTypeId ?? null, settled: true,
  currency: 'MYR', amount: o.value, value: o.value,
});
const breakdown = (parts, o = {}) => ({
  linked: true, settled: true, unsettled: [], parts, totals: {}, difference: 0, converted: [], ...o,
});
const payout = (paidOut) => ({ paidOut, txnDate: '2026-11-13' });
const rows = (j) => j.lines.map(l => [l.accountCode, l.debitSen, l.creditSen]);

test('one line per booking; a booking with money taken back is a debit; the host fee a debit', () => {
  const parts = [
    part({ id: 'a', type: 'Cancellation Fee', code: 'HMFEE', kind: 'host_fee', value: -20276 }),
    part({ id: 'b', code: 'HMFEE', value: 50000 }),
    part({ id: 'c', type: 'Adjustment', code: 'HMFEE', value: -70074 }),
    part({ id: 'd', code: 'HMONE', value: 44567 }),
    part({ id: 'e', code: 'HMTWO', value: 77199 }),
    part({ id: 'f', type: 'Resolution Payout', code: 'HMTWO', kind: 'company', incomeKind: 'aircover', value: 5389 }),
  ];
  const paid = parts.reduce((n, p) => n + p.value, 0);
  const j = journalFor(payout(paid), breakdown(parts), DEFAULT_JOURNAL_ACCOUNTS);
  assert.equal(j.ok, true);
  assert.deepEqual(rows(j), [
    ['310-0010', paid, 0],
    ['660-0020', 20276, 0],
    ['550-0010', 20074, 0], // HMFEE: 500.00 paid, 700.74 taken back
    ['550-0010', 0, 44567],
    ['550-0010', 0, 77199],
    ['800-0020', 0, 5389],
  ]);
  assert.equal(j.debitSen, j.creditSen);
  assert.match(j.lines[2].notes, /^Reservation: HMFEE/);
});

test('company income: the sub-type finance chose, else the type, else the kind’s type; a rebate on its own line', () => {
  assert.equal(keyOf({ kind: 'company', typeId: 'ait-additional', subTypeId: 'ait-pickup', incomeKind: 'additional_charge' }), 'ait-pickup');
  assert.equal(keyOf({ kind: 'company', typeId: 'ait-compensation', subTypeId: null, incomeKind: 'additional_charge' }), 'ait-compensation');
  assert.equal(keyOf({ kind: 'company', typeId: null, subTypeId: null, incomeKind: 'cancelled_paid' }), 'ait-cancelled-paid');
  assert.equal(keyOf({ kind: 'other', typeId: null, subTypeId: null, incomeKind: null }), 'other');
  const parts = [
    part({ id: 'a', type: 'Cancellation Fee', code: 'HMM88', kind: 'host_fee', value: -24120 }),
    part({ id: 'b', type: 'Misc Credit', kind: 'other', details: 'Quarterly rebate', value: 535272 }),
    part({ id: 'c', type: 'Resolution Payout', code: 'HMX', kind: 'company', incomeKind: 'additional_charge', typeId: 'ait-additional', subTypeId: 'ait-early-late', value: 5000 }),
    part({ id: 'd', type: 'Resolution Payout', code: 'HMY', kind: 'company', incomeKind: 'additional_charge', typeId: 'ait-new-type', value: 1000 }),
  ];
  const j = journalFor(payout(517152), breakdown(parts), DEFAULT_JOURNAL_ACCOUNTS);
  assert.deepEqual(rows(j), [['310-0010', 517152, 0], ['660-0020', 24120, 0], ['810-0030', 0, 535272], ['800-0010', 0, 5000], ['810-0030', 0, 1000]]);
});

test('refused: not settled, lines not all there, a part with no account', () => {
  const parts = [part({ id: 'a', code: 'HMA', value: 1000 })];
  assert.match(journalFor(payout(1000), breakdown(parts, { settled: false, unsettled: ['HMA'] }), DEFAULT_JOURNAL_ACCOUNTS).reason, /Not settled yet: HMA/);
  assert.match(journalFor(payout(1000), breakdown([], { linked: false }), DEFAULT_JOURNAL_ACCOUNTS).reason, /upload its Airbnb file again/);
  assert.match(journalFor(payout(1500), breakdown(parts, { difference: 500 }), DEFAULT_JOURNAL_ACCOUNTS).reason, /do not add up/);
  assert.match(journalFor(payout(1000), breakdown(parts), { bank: '310-0010' }).reason, /No account code for: stay/);
});

// Finance, 21 Dec 2026: the system makes the entry "with units". Each booking's line names the unit it was spent in; a
// guest who moved part-way has a line per unit, shared by nights as the owner statement shares it (the last unit the
// sen left over); the bank line, a line with no booking and a booking the system does not hold name none.
test('each booking line names its unit; a moved guest is shared by nights; the bank and a rebate name none', () => {
  const parts = [
    part({ id: 'a', code: 'HMONE', value: 30000 }),
    part({ id: 'b', code: 'HMMOVED', value: 100001 }),
    part({ id: 'c', type: 'Resolution Payout', code: 'HMONE', kind: 'company', incomeKind: 'aircover', value: 2000 }),
    part({ id: 'd', type: 'Misc Credit', kind: 'other', details: 'Quarterly rebate', value: 500 }),
    part({ id: 'e', code: 'HMNOTHERE', value: 700 }),
  ];
  const units = {
    HMONE: [{ unitId: 'u-1', unit: 'A-01-01', nights: 2 }],
    HMMOVED: [{ unitId: 'u-2', unit: 'B-02-02', nights: 1 }, { unitId: 'u-3', unit: 'C-03-03', nights: 2 }],
  };
  const paid = parts.reduce((n, p) => n + p.value, 0);
  const j = journalFor(payout(paid), breakdown(parts), DEFAULT_JOURNAL_ACCOUNTS, {}, units);
  assert.equal(j.ok, true);
  assert.deepEqual(j.lines.map(l => [l.accountCode, l.debitSen, l.creditSen, l.unitId]), [
    ['310-0010', paid, 0, null],
    ['550-0010', 0, 30000, 'u-1'],
    ['550-0010', 0, 33334, 'u-2'], // 1 night of 3
    ['550-0010', 0, 66667, 'u-3'], // 2 nights, and the sen left over
    ['800-0020', 0, 2000, 'u-1'],
    ['810-0030', 0, 500, null],
    ['550-0010', 0, 700, null],
  ]);
  assert.equal(j.debitSen, j.creditSen);
  assert.equal(j.lines[3].unit, 'C-03-03');
  assert.match(j.lines[2].notes, /^Reservation: HMMOVED/);
  assert.match(j.lines[3].notes, /^Reservation: HMMOVED/);
});

test('sharing by nights: adds up to the amount; money taken back shared too; no nights at all goes to the first', () => {
  assert.deepEqual(shareByNights(90001, [4, 8]), [30000, 60001]);
  assert.deepEqual(shareByNights(-1000, [1, 2]), [-333, -667]);
  assert.deepEqual(shareByNights(1000, [0, 0]), [1000, 0]);
  assert.deepEqual(shareByNights(1000, [3, 0]), [1000, 0]);
});
