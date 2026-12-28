// node --test src/lib/integrationTally.test.mjs. The Integrations header never says "All healthy" over nothing connected,
// and a failed email counts under Needs attention (walk W8-27).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { integrationTally } = await import('./integrationTally.ts');

const row = (state, lastError = null) => ({ state, lastError });

test('nothing connected: no "All healthy"', () => {
  const t = integrationTally([row('not_connected'), row('not_connected'), row('manual')], 'not_connected');
  assert.equal(t.connected, 0);
  assert.equal(t.problems, 0);
  assert.equal(t.attentionHint, 'Nothing connected yet');
});

test('an email whose key is not set and whose messages failed needs attention, once', () => {
  const t = integrationTally([row('not_connected', '1 message failed in the last 7 days.'), row('not_connected')], 'not_connected');
  assert.equal(t.problems, 1);
  assert.equal(t.notConnected, 2);
  assert.equal(t.total, 3);
  assert.equal(t.attentionHint, 'See the cards below');
});

test('connected and quiet: all healthy; a slow connection is counted once in the total', () => {
  assert.equal(integrationTally([row('connected'), row('manual')], 'connected').attentionHint, 'All healthy');
  const t = integrationTally([row('degraded', 'slow'), row('connected')], null);
  assert.deepEqual([t.connected, t.problems, t.total], [2, 1, 2]);
});
