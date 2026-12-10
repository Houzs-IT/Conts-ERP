// node --test src/lib/stickyScrollbar.test.mjs (npm test). The table and its copied scroll bar, with scroll events
// delivered a frame late as a browser does.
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
  // Frame 1: the wheel moves the table to 100; its scroll event moves the bar.
  box.scrollLeft = 100; box.fire('scroll');
  assert.equal(bar.scrollLeft, 100);
  // Frame 2: the smooth scroll has the table at 130 when the bar's event (from frame 1) arrives, then the table's.
  box.scrollLeft = 130; bar.fire('scroll'); box.fire('scroll');
  assert.equal(box.scrollLeft, 130);
  assert.equal(bar.scrollLeft, 130);
});

test('dragging the copied bar still moves the table', () => {
  const box = new El(), bar = new El(), fill = new El();
  followBox(box, bar, fill, null);
  bar.scrollLeft = 400; bar.fire('scroll');
  assert.equal(box.scrollLeft, 400);
  box.fire('scroll'); // the table's echo
  bar.scrollLeft = 450; bar.fire('scroll');
  assert.equal(box.scrollLeft, 450);
});
