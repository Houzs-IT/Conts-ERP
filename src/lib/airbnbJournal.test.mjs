// node --experimental-strip-types --test src/lib/airbnbJournal.test.mjs. The journal entry for one Airbnb payout
// (finance, 18 Dec 2026): Dr bank, one line per booking, money taken back on the other side, only once settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalFor, keyOf, DEFAULT_JOURNAL_ACCOUNTS } from '../../functions/_lib/airbnbJournal.ts';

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
