// node --test src/lib/occupancyOneRule.test.mjs (NODE_OPTIONS=--experimental-strip-types). Occupancy has one rule
// (functions/_lib/revenue.ts activeMetrics): booked nights over the days each unit was live. The Dashboard and
// Performance read 90.3% and 30.1% for the same month while they each divided by their own count of units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { activeMetrics } = await import('../../functions/_lib/revenue.ts');

const FAR = '2100-01-01';
const sep = ['2026-09-01', '2026-10-01'];

test('a unit counts the days it was live in the month, not half a unit', () => {
  const live = new Map([
    ['whole', { from: '2026-01-05', toExclusive: FAR }],
    ['from-20th', { from: '2026-09-20', toExclusive: FAR }],
    ['stopped-10th', { from: '2026-03-01', toExclusive: '2026-09-10' }],
    ['not-yet', { from: '2026-10-02', toExclusive: FAR }],
    ['gone', { from: '2026-01-01', toExclusive: '2026-08-31' }],
  ]);
  const rows = [
    { unit_id: 'whole', nights: 15, gross: 300000 },
    { unit_id: 'from-20th', nights: 10, gross: 200000 },
  ];
  const m = activeMetrics(rows, ...sep, live, null);
  assert.equal(m.liveDays, 30 + 11 + 9, 'whole month, 20th to 30th, 1st to 9th');
  assert.equal(m.nights, 25);
  assert.equal(m.occupancy, 50);
  assert.equal(m.activeUnits, 1.7, '50 live days of a 30-day month');
  assert.equal(m.adr, 20000);
  assert.equal(m.revpar, 10000);
  assert.equal(m.perUnit, 300000, 'income over live unit-days / days in the month');
});

test('only the counted units add live days, and no live day means no occupancy', () => {
  const live = new Map([['a', { from: '2026-09-01', toExclusive: FAR }], ['rent-to-rent', { from: '2026-09-01', toExclusive: FAR }]]);
  assert.equal(activeMetrics([{ unit_id: 'a', nights: 30, gross: 0 }], ...sep, live, new Set(['a'])).liveDays, 30);
  const none = activeMetrics([], ...sep, new Map(), null);
  assert.deepEqual([none.liveDays, none.occupancy, none.activeUnits, none.perUnit], [0, 0, 0, 0]);
});

test('a window of months has the live days of its months, so a headline agrees with its bars', () => {
  const live = new Map([['a', { from: '2026-08-17', toExclusive: FAR }], ['b', { from: '2026-01-01', toExclusive: '2026-09-21' }]]);
  const aug = activeMetrics([], '2026-08-01', '2026-09-01', live, null).liveDays;
  const sepDays = activeMetrics([], ...sep, live, null).liveDays;
  assert.equal(activeMetrics([], '2026-08-01', '2026-10-01', live, null).liveDays, aug + sepDays);
});

test('the Dashboard and Performance both take a month\'s occupancy from activeMetrics over the same units and days', () => {
  const read = p => readFileSync(new URL(`../../functions/api/${p}`, import.meta.url), 'utf8');
  const trend = read('dashboard/trend.ts'), analytics = read('analytics/index.ts'), kpis = read('dashboard/kpis.ts');
  // The month, its live windows and the counted units, word for word the same on both screens.
  const monthCall = /activeMetrics\([^;]*?, `\$\{p\}-01`, monthEndExclusive\(p\), live, counted\)/;
  assert.match(trend, monthCall);
  assert.match(analytics, monthCall);
  for (const [name, src] of [['trend', trend], ['analytics', analytics], ['kpis', kpis]]) {
    assert.match(src, /dashboardUnits\(env\)/, `${name} counts the dashboard's units`);
    assert.match(src, /liveWindows\(env, /, `${name} reads the live windows`);
  }
  // Performance has no occupancy arithmetic of its own left: no listed-unit count times days in the month.
  assert.doesNotMatch(analytics, /daysIn\(|listed \* |is_listed = 1[^`]*`\)\)\.map/);
  assert.doesNotMatch(analytics, /metrics\([^)]*\)\.occupancy/);
});
