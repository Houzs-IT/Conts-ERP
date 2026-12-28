// node --test src/lib/mcpMetrics.test.mjs. metric_definition (functions/_lib/mcpMetrics.ts): every figure says how it is
// worked out, and a figure that is not listed is never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const M = await import('../../functions/_lib/mcpMetrics.ts');

test('the figures of the quick answers are each written out in full, from code that exists', () => {
  assert.deepEqual(M.METRICS.map(m => m.id).sort(), ['arrears', 'booking_pace', 'cancellations', 'channel_mix', 'occupancy', 'owner_statement', 'payables', 'revenue', 'vacancy']);
  for (const m of M.METRICS) {
    for (const k of ['label', 'meaning', 'howWorkedOut', 'readFrom', 'freshness', 'lookedAfterBy']) assert.ok(m[k].length > 5, `${m.id} ${k}`);
    for (const f of m.computedIn.match(/functions\/[\w/[\].-]+\.ts/g)) assert.ok(existsSync(new URL(`../../${f}`, import.meta.url)), f);
  }
  const server = readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.match(server, /\n  METRIC_DEFINITION_TOOL,/);
});

test('a question finds its figure; anything else is not defined and is not guessed', () => {
  const found = q => M.metricDefinition({ question: q }).body.figure?.id;
  assert.equal(found('What is our occupancy rate?'), 'occupancy');
  assert.equal(found('how much do we owe suppliers'), 'payables');
  assert.equal(found('owner statements last month'), 'owner_statement');
  assert.equal(found('cancellation rate'), 'cancellations');
  for (const q of ['gross profit margin after all costs', 'customer lifetime value', 'revenue per available room after cleaning costs']) {
    const r = M.metricDefinition({ question: q });
    assert.equal(r.body.matched, false, q);
    assert.match(r.body.answer, /not defined in The Conts ERP/);
    assert.equal(r.note, 'no-guide');
  }
  assert.equal(M.metricDefinition({ id: 'ebitda' }).body.matched, false);
  assert.equal(M.metricDefinition({}).body.figures.length, M.METRICS.length);
});
