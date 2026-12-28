// node --test src/lib/mobileTabBar.test.mjs. The office phone bar (src/components/MobileTabBar.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../components/MobileTabBar.tsx', import.meta.url), 'utf8');

// No browser here, so this pins the layout rule: equal shares gave each of five tabs 64px at 320 wide,
// and "Reservations" needs 66px, so it read "Reservati...".
test('the bar sizes each tab by its label, not in equal shares', () => {
  const columns = source.match(/gridTemplateColumns: `repeat\(\$\{tabs\.length \+ 1\}, ([^`]+)\)`/)?.[1];
  assert.equal(columns, 'auto');
});

// The other half: a tab must still be able to shrink, or a long label would push Menu off the screen.
test('each tab can still shrink, shortening its label only when the bar is full', () => {
  assert.equal(source.match(/minWidth: 0, display: 'flex', flexDirection: 'column'/g)?.length, 2);
  assert.match(source, /textOverflow: 'ellipsis'/);
});
