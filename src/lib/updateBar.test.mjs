// Where the update bar sits: on a phone it is part of the page, at the top, so it covers no button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const bar = read('components/UpdateNotice.tsx');
const css = read('styles/devices.css');

test('on a phone and in the field app the bar is in the page flow at the top, under the clock and battery', () => {
  const phone = css.slice(css.indexOf('/* ---- The update bar'));
  assert.match(phone, /\[data-new-version\]\[data-in-flow\] \{[^}]*position: static !important;[^}]*order: -1;/);
  assert.match(phone, /padding-top: calc\(env\(safe-area-inset-top\) \+ \d+px\)/);
  // A sheet or a dialog goes over it: it must not stay on top of their buttons.
  assert.match(phone, /z-index: auto !important/);
  assert.match(bar, /data-in-flow=\{device\.cls !== 'desktop' \|\| \(!!role && FIELD_ROLES\.includes\(role\)\)/);
  // No bottom offset is left to guess a button's height with.
  assert.doesNotMatch(bar, /max-md:bottom|data-action-bar/);
});

test('the full-height shell makes room for the bar', () => {
  assert.match(css, /#root:has\(> \[data-in-flow\]\) > \[data-app-shell\] > \* \{[^}]*height: auto !important/);
  assert.match(read('components/AppShell.tsx'), /data-app-shell/);
});

test('one bar at a time: the supply chain screen on show has its own', () => {
  assert.match(read('components/SupplyChainEngine.tsx'), /conts:update-bar/);
  assert.match(css, /html\[data-engine-bar\] \[data-new-version\]:not\(\[data-save-first\]\) \{ display: none; \}/);
});
