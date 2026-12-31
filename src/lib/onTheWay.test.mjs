import assert from 'node:assert/strict';
import test from 'node:test';
import { canTakeNewVersion, sentOff, TAB_OLD_AFTER_MS } from './onTheWay.ts';

const tab = { ageMs: TAB_OLD_AFTER_MS, now: TAB_OLD_AFTER_MS, pathname: '/owners', unsaved: false, frameOpen: false, hidden: false };

test('a tab two hours old takes the new version, a younger one does not', () => {
  assert.equal(canTakeNewVersion(tab), true);
  assert.equal(canTakeNewVersion({ ...tab, ageMs: TAB_OLD_AFTER_MS - 1 }), false);
});

test('never over something typed, a form page, the supply chain screens or a tab out of view', () => {
  for (const change of [{ unsaved: true }, { pathname: '/properties/units/new' }, { frameOpen: true }, { hidden: true }]) {
    assert.equal(canTakeNewVersion({ ...tab, ...change }), false, JSON.stringify(change));
  }
});

test('not while a report the last page asked for is on its way; the next page\'s own questions do not count', () => {
  let now = tab.ageMs;
  const answered = sentOff(false, () => now);
  assert.equal(canTakeNewVersion({ ...tab, ageMs: now, now: now + 500 }), true);
  now += 1_500;
  assert.equal(canTakeNewVersion({ ...tab, now }), false);
  answered(true);
  assert.equal(canTakeNewVersion({ ...tab, now }), true);
});

test('not while a save is on its way, nor in the ten seconds after it', () => {
  let now = tab.ageMs + 60_000;
  const answered = sentOff(true, () => now);
  assert.equal(canTakeNewVersion({ ...tab, now }), false);
  answered(true);
  assert.equal(canTakeNewVersion({ ...tab, now: now + 9_000 }), false);
  assert.equal(canTakeNewVersion({ ...tab, now: now + 11_000 }), true);
});
