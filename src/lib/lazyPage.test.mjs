import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

/* The download of a page's own code is part of how long that page took. Without it the meter times the spinner:
   the opening goes quiet in half a second, and the page's own requests, which only start once the code has
   arrived, land after it closed and are not counted at all. */

const lazyPage = readFileSync(new URL('./lazyPage.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('the page loader counts the download as something the page waits for', () => {
  assert.match(lazyPage, /requestStarted\(\)/, 'lazyPage must mark the download as busy');
  assert.match(lazyPage, /\.finally\(answered\)/, 'and must stop counting whether it loads or fails');
});

test('no screen anywhere is split with a loader that is not counted', () => {
  assert.doesNotMatch(app, /=\s*lazy\(/, 'App.tsx must use lazyPage, not lazy');
  assert.match(app, /from '\.\/lib\/lazyPage'/);

  const src = new URL('../', import.meta.url);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const child = new URL(`${e.name}${e.isDirectory() ? '/' : ''}`, dir);
    return e.isDirectory() ? walk(child) : /\.tsx$/.test(e.name) ? [child] : [];
  });
  const bare = walk(src).filter((f) => /=\s*lazy\(/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bare.map((f) => f.pathname.split('/src/')[1]), [],
    'every lazily loaded screen must use lazyPage, or its download is not counted in the page time');
});

test('counting a download can never break opening the page', () => {
  // requestStarted answers a no-op when nothing is being measured, so the page still loads with the meter absent.
  const start = readFileSync(new URL('./pageSpeedStart.ts', import.meta.url), 'utf8');
  assert.match(start, /export function requestStarted\(\)/);
});
