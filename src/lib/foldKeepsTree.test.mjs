// A fold, unfold or rotate on a touch device must not change which component tree a screen shows (lib/deviceClass.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { treeClass } from './deviceClass.ts';

test('a touch device keeps the tree it opened with', () => {
  assert.equal(treeClass('phone', 'tablet', true), 'phone');
  assert.equal(treeClass('tablet', 'phone', true), 'tablet');
  assert.equal(treeClass('desktop', 'tablet', true), 'desktop');
});

test('a mouse follows the window as before', () => {
  assert.equal(treeClass('phone', 'desktop', false), 'desktop');
  assert.equal(treeClass('desktop', 'phone', false), 'phone');
});

test('the calendar chooses between its two trees by that rule', () => {
  const page = readFileSync(new URL('../pages/CalendarPage.tsx', import.meta.url), 'utf8');
  const chooser = page.slice(page.indexOf('export default function CalendarPage'), page.indexOf('function CalendarBoard'));
  assert.match(chooser, /useTreeDevice\(\) === 'phone'/);
});
