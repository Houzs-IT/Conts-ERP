import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { whyKept } = await import('../../functions/_lib/cleanCancel.ts');

const open = (o = {}) => ({ state: 'assigned', started_at: null, files: 0, damage: 0, money: 0, charge_id: null, ...o });
const done = (o = {}) => ({ state: 'resolved', started_at: '2026-11-16T03:00:00.000Z', files: 0, damage: 0, money: 1, charge_id: 'e-1', ...o });

test('an open job no cleaner started goes, whoever deletes it', () => {
  for (const finished of ['keep', 'management', 'delete']) assert.equal(whyKept(open(), finished), null);
});

test('an open job a cleaner started, or one with photos, is kept: mark it done instead', () => {
  assert.equal(whyKept(open({ started_at: '2026-12-08T02:00:00.000Z' }), 'delete'), 'a cleaner started it; mark it done instead');
  assert.equal(whyKept(open({ state: 'in_progress' }), 'delete'), 'a cleaner started it; mark it done instead');
  assert.equal(whyKept(open({ files: 2 }), 'delete'), 'it has photos or videos; mark it done instead');
  assert.equal(whyKept(open({ money: 1 }), 'delete'), 'money is already recorded on it');
});

test('a finished job stays when closing overdue jobs, and for anyone but management', () => {
  assert.equal(whyKept(done(), 'keep'), 'already done');
  assert.equal(whyKept(done()), 'already done');
  assert.equal(whyKept(done(), 'management'), 'it is done; only management deletes a finished job');
});

test('management deletes a finished job with its charge to the unit, though a cleaner started it', () => {
  assert.equal(whyKept(done(), 'delete'), null);
  assert.equal(whyKept(done({ money: 0, charge_id: null }), 'delete'), null);
});

test('a finished job\'s photos and videos go with it', () => {
  assert.equal(whyKept(done({ files: 34 }), 'delete'), null);
});

test('a finished job is kept when damage was reported from it or other money is on it', () => {
  assert.equal(whyKept(done({ damage: 1 }), 'delete'), 'damage was reported from it');
  assert.equal(whyKept(done({ money: 2 }), 'delete'), 'money other than its charge to the unit is recorded on it');
  assert.equal(whyKept(done({ charge_id: null }), 'delete'), 'money other than its charge to the unit is recorded on it');
});

test('counts from the database may come as text', () => {
  assert.equal(whyKept(done({ files: '3', money: '1' }), 'delete'), null);
  assert.equal(whyKept(open({ files: '1' }), 'delete'), 'it has photos or videos; mark it done instead');
});
