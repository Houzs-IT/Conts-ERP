// node --test src/lib/performanceIncome.test.mjs. Performance's income total is the Dashboard's Reservation Income:
// the same units and the same name. It was labelled "Guest total" and counted every unit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('Performance and the Dashboard add up income over the same units', () => {
  const sameUnits = /const rows = counted \? allRows\.filter\(r => counted\.has\(r\.unit_id\)\) : allRows;/;
  assert.match(read('functions/api/dashboard/trend.ts'), sameUnits);
  assert.match(read('functions/api/analytics/index.ts'), sameUnits);
});

test('what the other units brought in is reported beside the total, not inside it', () => {
  const api = read('functions/api/analytics/index.ts'), page = read('src/pages/AnalyticsPage.tsx');
  assert.match(api, /grossBookingValue: metrics\(window, 0\)\.gross, otherUnitsIncome: metrics\(allWindow, 0\)\.gross - metrics\(window, 0\)\.gross/);
  assert.match(page, /otherUnitsIncome \?\? 0\) > 0/);
});

test('Performance names the figure as the Dashboard does', () => {
  const page = read('src/pages/AnalyticsPage.tsx'), dash = read('src/pages/DashboardPage.tsx');
  for (const label of ["{ label: 'Reservation Income', value: money(", "{ label: 'Recorded as paid', value: money("]) {
    assert.ok(page.includes(label), `Performance: ${label}`);
    assert.ok(dash.includes(label), `Dashboard: ${label}`);
  }
  assert.doesNotMatch(page, /guest total/i);
});
