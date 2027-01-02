// node --test src/lib/useToday.test.mjs. A page left open from 31 December 23:59 to 1 January, Malaysia time. The real
// Attendance screen is run. Synthetic ZZTEST data only.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { installTinyDom } from './tinyDom.mjs';

const tinyDom = installTinyDom();
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));

const stubs = {
  '/useApi': 'export const refreshingCount = () => 0; export const subscribeRefreshing = () => () => {}; export const useApi = p => ({ data: p ? globalThis.zzApi(p) : null, loading: false, error: null, reload: globalThis.zzReload, poll() {} });',
  '/lib/session': "export const useSession = () => ({ user: { role: 'management' } });",
  '/Toast': 'export const useToast = () => () => {};',
  '/DataTable': 'export const DataTable = p => p.header ?? null; export default DataTable;',
  '/useStepParams': "import { useSearchParams } from 'react-router-dom'; export const useStepParams = useSearchParams;",
};
const { outputFiles: [bundle] } = await build({
  stdin: { resolveDir: root + 'src', loader: 'tsx', contents: `
    export { act, createElement } from 'react';
    export { createRoot } from 'react-dom/client';
    export { MemoryRouter } from 'react-router-dom';
    export { useFollowing, useOnNewDay, useToday } from './lib/useToday';
    export { default as AttendanceTab } from './pages/workers/AttendanceTab';` },
  bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent',
  loader: { '.css': 'empty' }, define: { 'import.meta.env.DEV': 'false' },
  plugins: [{ name: 'stubs', setup(b) {
    const stub = path => Object.keys(stubs).find(end => path.endsWith(end));
    b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'stub' }));
    b.onResolve({ filter: /.*/ }, a => (stub(a.path) && a.namespace !== 'stub' ? { path: a.path, namespace: 'stub' } : undefined));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js', resolveDir: root, contents: stubs[stub(a.path)] ?? 'export default {}; export const icons = {};' }));
  } }],
});
const module = { exports: {} };
new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);
const { act, createElement, createRoot, MemoryRouter, useFollowing, useOnNewDay, useToday, AttendanceTab } = module.exports;

let page;
const open = async screen => {
  page = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => page.render(createElement(MemoryRouter, null, createElement(screen))));
};
const pass = ms => act(async () => mock.timers.tick(ms));
const all = (node, tag) => [...(node.nodeName === tag ? [node] : []), ...node.childNodes.flatMap(child => all(child, tag))];
const propsOf = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))];

beforeEach(() => {
  globalThis.zzReload = mock.fn();
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-31T23:59:00+08:00') });
});
afterEach(async () => { await act(async () => page.unmount()); mock.timers.reset(); document.body.childNodes = []; });

test('a page on today moves on, a picked day stays, and the server is asked again once', async () => {
  let pick;
  const Probe = () => {
    const [day, setDay] = useFollowing(useToday());
    pick = setDay;
    useOnNewDay(globalThis.zzReload);
    return createElement('p', null, day);
  };
  await open(Probe);
  assert.equal(document.body.textContent, '2026-12-31');
  await pass(60_000);
  assert.equal(document.body.textContent, '2027-01-01');
  await pass(5000);
  assert.equal(globalThis.zzReload.mock.callCount(), 1);
  await act(async () => pick(() => '2026-12-25'));
  await pass(24 * 36e5);
  assert.equal(document.body.textContent, '2026-12-25');
});

test('a computer that slept through midnight moves on when the page is looked at again', async () => {
  await open(() => createElement('p', null, useToday()));
  mock.timers.setTime(Date.parse('2026-12-31T23:59:30+08:00'));
  assert.equal(document.body.textContent, '2026-12-31');
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T09:00:00+08:00') });
  await act(async () => tinyDom.fireOnWindow('focus'));
  assert.equal(document.body.textContent, '2027-01-01');
});

test('Daily Attendance: Next day works after midnight, and the page asks for the new day', async () => {
  globalThis.zzApi = path => (path.startsWith('/attendance') ? { date: '2026-12-31', today: '2026-12-31', data: [] } : null);
  const nextDay = () => propsOf(all(document.body, 'BUTTON').find(button => button.textContent === 'Next day'));
  await open(AttendanceTab);
  assert.ok(nextDay().disabled);
  await pass(60_000);
  assert.ok(!nextDay().disabled);
  await pass(5000);
  assert.equal(globalThis.zzReload.mock.callCount(), 1);
});
