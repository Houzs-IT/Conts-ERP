import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneCardFacts, PHONE_FACTS } from './phoneCard.ts';

const col = (column, type = 'text', role = 'meta', extra = {}) => ({ column, type, role, explicit: false, exported: true, filled: true, ...extra });

test('a card shows four facts and keeps every other filled column behind the details', () => {
  const cols = [col('guest', 'text', 'title'), col('unit'), col('check in', 'date'), col('nights', 'number'), col('total', 'money'),
    col('state', 'status', 'badge'), col('source'), col('note', 'text', 'meta', { filled: false }), col('menu', 'text', 'meta', { exported: false })];
  const c = phoneCardFacts(cols);
  assert.equal([c.title, c.right, c.badge, ...c.meta].filter(Boolean).length, PHONE_FACTS);
  assert.deepEqual([c.title, c.right, c.badge, c.meta], ['guest', 'total', 'state', ['check in']]);
  assert.deepEqual(c.rest, ['unit', 'nights', 'source']);
});

test('without an amount or a state other columns fill the four, dates first', () => {
  const c = phoneCardFacts([col('name', 'text', 'title'), col('a'), col('b'), col('c'), col('due', 'date')]);
  assert.deepEqual(c.meta, ['a', 'b', 'due']);
  assert.deepEqual(c.rest, ['c']);
});

test('a column the page hides from the card is still reachable in the details', () => {
  const c = phoneCardFacts([col('name', 'text', 'title'), col('ref', 'ref', 'hide', { explicit: true })]);
  assert.deepEqual(c.rest, ['ref']);
});
