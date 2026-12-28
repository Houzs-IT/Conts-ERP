// node --test src/lib/mcpRunningPeriod.test.mjs. Drill, 25 Dec 2026: on the 10th, "how is this month?" compared ten days
// with the whole month before and answered "down 65%". Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const P = await import('../../functions/_lib/mcpConts4.ts');
const O = 'https://example.invalid', TODAY = '2026-12-10';
const perf = (nights, revenue, days) => ({ days, rows: [{ propertyName: 'ZZTEST', nights, revenue }] });
const res = (bookings, nights) => ({ totals: { bookings, nights } });

test('the same days of the period before, never past its end', () => {
  assert.deepEqual(P.resolvePeriod({}, TODAY).previousToDate, { label: '2026-11-01 to 2026-11-10', from: '2026-11-01', to: '2026-11-10' });
  assert.equal(P.resolvePeriod({}, '2026-12-31').previousToDate.to, '2026-11-30');
  assert.equal(P.resolvePeriod({ period: 'last_month' }, TODAY).previousToDate, undefined);
});

test('revenue: rates are compared, totals are not, and it says so', () => {
  const now = P.summariseRevenue(P.resolvePeriod({}, TODAY), perf(5, 100000, 10), perf(15, 300000, 30), null);
  assert.deepEqual(Object.keys(now.change).sort(), ['adrPct', 'occupancyPoints', 'revparPct']);
  assert.match(now.comparisonNote, /not finished[\s\S]*Do not work one out/);
  const closed = P.summariseRevenue(P.resolvePeriod({ month: '2026-11' }, TODAY), perf(15, 300000, 30), perf(10, 200000, 31), null);
  assert.equal(closed.change.revenuePct, 50);
  assert.equal(closed.change.nightsPct, 50);
  assert.equal('comparisonNote' in closed, false);
});

test('channels and the management report give no % on the totals of a running period', () => {
  const mix = p => P.summariseChannelMix(p, [{ channel: 'airbnb', reply: res(5, 10) }], { facets: { ch: [{ value: 'airbnb', count: 20 }] } }, null).channels[0];
  assert.equal('bookingsChangePct' in mix(P.resolvePeriod({}, TODAY)), false);
  assert.equal(mix(P.resolvePeriod({ month: '2026-11' }, TODAY)).bookingsChangePct, -75);
  const q = P.summariseContsReport(P.resolvePeriod({ period: 'quarter' }, TODAY), { reservations: res(5, 10), prevReservations: res(20, 40), statementsAll: { periods: [{ period: '2026-10', net: 100, count: 1 }, { period: '2026-07', net: 300, count: 3 }] } });
  assert.equal('reservationsChangePct' in q.reservations, false);
  assert.equal('netPayoutChangePct' in q.ownerStatements, false);
  // A year is already read to the same day of last year, so its % is fair and stays.
  const y = P.summariseContsReport(P.resolvePeriod({ period: 'year' }, TODAY), { reservations: res(30, 60), prevReservations: res(20, 40) });
  assert.equal(y.reservations.reservationsChangePct, 50);
  assert.equal(y.reservations.comparedWith, 'the same days of last year');
});

test('invoices are compared with the same days of the month before', () => {
  const inv = (invoiceDate, totalSen) => ({ invoiceDate, totalSen, status: 'CONFIRMED', customerName: 'ZZTEST' });
  const r = P.summariseDreamCrafterReport(P.resolvePeriod({}, TODAY), O, { data: [inv('2026-12-05', 20000), inv('2026-11-05', 10000), inv('2026-11-25', 90000)] }, null);
  assert.deepEqual([r.sales.totalRm, r.sales.previous.totalRm, r.sales.changePct], [200, 100, 100]);
  assert.equal(r.comparedWith.to, '2026-11-10');
  assert.match(r.comparisonNote, /same number of days/);
});
