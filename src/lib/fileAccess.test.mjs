// node --test src/lib/fileAccess.test.mjs. Which areas open which kind of file (functions/_lib/fileAccess.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { mayOpenFile } = await import('../../functions/_lib/fileAccess.ts');
const only = area => ({ [area]: 'view' });
const opens = (area, d) => mayOpenFile(only(area), d);

test('an owner\'s money papers are not opened by being let into Units or Operations', () => {
  for (const kind of ['statement', 'invoice', 'payout_advice']) {
    const d = { kind, unit_id: 'u1', owner_id: 'o1' };
    for (const a of ['properties', 'operations', 'maintenance', 'cleaning', 'hr', 'performance']) assert.equal(opens(a, d), false, `${a} ${kind}`);
    for (const a of ['owners', 'finance']) assert.equal(opens(a, d), true, `${a} ${kind}`);
  }
  assert.equal(opens('properties', { kind: 'contract', owner_id: 'o1' }), false);
});

test('a contract is for the people who keep the unit\'s papers', () => {
  const d = { kind: 'contract', unit_id: 'u1' };
  for (const a of ['properties', 'contracts', 'owners', 'finance']) assert.equal(opens(a, d), true, a);
  for (const a of ['operations', 'cleaning', 'maintenance']) assert.equal(opens(a, d), false, a);
});

test('job files: the people on the work see the photos, the price papers go to repairs and finance', () => {
  for (const a of ['operations', 'properties', 'maintenance']) assert.equal(opens(a, { kind: 'photo', unit_id: 'u1', maintenance_id: 'm1' }), true, a);
  assert.equal(opens('finance', { kind: 'photo', unit_id: 'u1', maintenance_id: 'm1' }), false);
  for (const kind of ['purchase', 'claim', 'invoice', 'receipt']) {
    const d = { kind, unit_id: 'u1', maintenance_id: 'm1' };
    for (const a of ['operations', 'maintenance', 'finance']) assert.equal(opens(a, d), true, `${a} ${kind}`);
    for (const a of ['properties', 'cleaning']) assert.equal(opens(a, d), false, `${a} ${kind}`);
  }
  assert.equal(opens('cleaning', { kind: 'photo', unit_id: 'u1', task_id: 't1' }), true);
});

test('a file attached to nothing: a selfie is HR\'s, a scanned bill is finance\'s', () => {
  assert.equal(opens('hr', { kind: 'photo' }), true);
  for (const a of ['finance', 'owners', 'properties', 'operations']) assert.equal(opens(a, { kind: 'photo' }), false, a);
  assert.equal(opens('finance', { kind: 'receipt' }), true);
  assert.equal(opens('operations', { kind: 'receipt' }), false);
  assert.equal(mayOpenFile({ finance: 'none' }, { kind: 'receipt' }), false);
  assert.equal(mayOpenFile({}, { kind: 'something new', unit_id: 'u1' }), false);
});
