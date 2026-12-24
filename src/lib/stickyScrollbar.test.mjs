import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followBox } from './stickyScrollbar.ts';

class El {
  scrollLeft = 0; style = {}; children = []; offsetHeight = 0; clientHeight = 0; clientWidth = 1000; scrollWidth = 2000;
  #on = new Map();
  addEventListener(t, f) { this.#on.set(t, f); }
  removeEventListener(t) { this.#on.delete(t); }
  fire(t) { this.#on.get(t)?.(); }
  getBoundingClientRect() { return { top: 0, bottom: 500, left: 0 }; }
}
globalThis.getComputedStyle = () => ({});
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.window = { innerHeight: 900, addEventListener() {}, removeEventListener() {} };

test('a smooth sideways scroll of the table runs on: the bar\'s late echo does not pull it back', () => {
  const box = new El(), bar = new El(), fill = new El();
  followBox(box, bar, fill, null);
  box.scrollLeft = 100; box.fire('scroll');
  assert.equal(bar.scrollLeft, 100);
  box.scrollLeft = 130; bar.fire('scroll'); box.fire('scroll');
  assert.equal(box.scrollLeft, 130);
  assert.equal(bar.scrollLeft, 130);
});

test('dragging the copied bar still moves the table', () => {
  const box = new El(), bar = new El(), fill = new El();
  followBox(box, bar, fill, null);
  bar.scrollLeft = 400; bar.fire('scroll');
  assert.equal(box.scrollLeft, 400);
  box.fire('scroll');
  bar.scrollLeft = 450; bar.fire('scroll');
  assert.equal(box.scrollLeft, 450);
});
