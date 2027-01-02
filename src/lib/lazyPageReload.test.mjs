// node --test src/lib/lazyPageReload.test.mjs. A screen whose file a newer release removed keeps loading until the page
// has reloaded itself; it does not draw a crash first. React's own lazy() is used, as the app uses it.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const out = await build({
  stdin: { contents: "export * from './lazyPage'; export { isStaleBuildError } from '../components/CrashScreen';", resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'error', external: ['../lib/errorReporter'],
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.PROD': 'true' },
});
const fresh = () => import(`data:text/javascript;base64,${Buffer.from(`${out.outputFiles[0].text}\n//${Math.random()}`).toString('base64')}`);
mock.timers.enable({ apis: ['setTimeout'] }); // the wait for the reload is 15 seconds
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** What React does each time it draws the screen: still loading (it throws the promise), drawn, or a crash. */
function draw(page) {
  try { return { drawn: page._init(page._payload) }; } catch (e) { return typeof e?.then === 'function' ? 'loading' : { crash: e }; }
}

test('a file the newer release removed: the screen stays loading while the page reloads', async () => {
  const { lazyPage, reloadStarted } = await fresh();
  const page = lazyPage(async () => { reloadStarted?.(); return undefined; }); // Vite answers nothing once main.tsx stops its error
  assert.equal(draw(page), 'loading');
  await settle();
  assert.equal(draw(page), 'loading');
});

test('the same for a screen picked by name out of its file', async () => {
  const { lazyPage, reloadStarted } = await fresh();
  const page = lazyPage(async () => { reloadStarted?.(); const file = undefined; return { default: file.HolidayList }; });
  draw(page);
  await settle();
  assert.equal(draw(page), 'loading');
});

test('with no reload on its way, a failed download still reaches the crash screen, and a good one is drawn', async () => {
  const { lazyPage } = await fresh();
  const gone = new Error('Failed to fetch dynamically imported module: /assets/x.js');
  const bad = lazyPage(() => Promise.reject(gone)), Screen = () => null, good = lazyPage(async () => ({ default: Screen }));
  draw(bad); draw(good);
  await settle();
  assert.equal(draw(bad).crash, gone);
  assert.equal(draw(good).drawn, Screen);
});

test('a reload that never happens ends in the newer-version message, not an endless spinner', async () => {
  const { lazyPage, reloadStarted, isStaleBuildError } = await fresh();
  const page = lazyPage(async () => { reloadStarted?.(); return undefined; });
  draw(page);
  await settle();
  assert.equal(draw(page), 'loading');
  mock.timers.tick(15_000);
  await settle();
  assert.ok(isStaleBuildError(draw(page).crash));
});

test('Safari and Chrome wordings of a missing file are both the newer-version message, other faults are not', async () => {
  const { isStaleBuildError } = await fresh();
  assert.ok(isStaleBuildError(new TypeError("undefined is not an object (evaluating 'e._result.default')")));
  assert.ok(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'default')")));
  assert.ok(!isStaleBuildError(new TypeError("undefined is not an object (evaluating 'e.amount')")));
});
