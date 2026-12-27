// node --test src/lib/storeReadiness.test.mjs. Ahead of the app stores: files the supply chain frame cannot save in the
// phone app, a clock-in whose answer is lost, file links on iPhone, the two "go home" links, "Forgot your PIN?", and
// wording a reviewer would read. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

const root = new URL('../..', import.meta.url).pathname;
const source = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

/** The named page or component, built with the esbuild vite ships so it runs here without a browser. `stubs` replaces
 *  an imported module (by the end of its path) with the given code. */
async function load(entry, stubs = {}, jsxRuntime) {
  const { build } = await import('esbuild');
  const { outputFiles: [bundle] } = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' }, define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent',
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onResolve({ filter: /.*/ }, a => Object.keys(stubs).some(end => a.path.endsWith(end)) ? { path: a.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js',
        contents: Object.entries(stubs).find(([end]) => a.path.endsWith(end))?.[1] ?? 'export default {}; export const icons = {};' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.text)(name => (name === 'react/jsx-runtime' && jsxRuntime) || require(name), module, module.exports);
  return module.exports;
}
const draw = element => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { MemoryRouter } = require('react-router-dom');
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
};

test('a file from the supply chain frame is saved by the page holding it', async () => {
  const { saveEngineFile, engineFileProblem } = await import('./engineFile.ts');
  const links = [];
  const doc = { createElement: () => { const a = { click() { links.push({ href: a.href, download: a.download }); } }; return a; } };
  // Its own clean-up waits a minute; run it now so the test does not.
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = run => run();
  try {
    saveEngineFile(new Blob(['ZZTEST'], { type: 'application/pdf' }), 'ZZTEST-PO.pdf', doc);
    saveEngineFile('https://zztest.invalid/x', 'x', doc);
  } finally { globalThis.setTimeout = wait; }
  assert.equal(links.length, 1);
  assert.match(links[0].href, /^blob:/);
  assert.equal(links[0].download, 'ZZTEST-PO.pdf');
  assert.match(engineFileProblem('print').title, /cannot be printed/);
  const frame = await source('src/components/SupplyChainEngine.tsx');
  assert.match(frame, /type: 'conts:theme', theme, side, app: !!window\.Capacitor/);
  // The listener refuses any other origin or window before it looks at what was sent.
  assert.ok(frame.indexOf('e.source !== frame.current?.contentWindow') < frame.indexOf("e.data?.type === 'conts:file' && window.Capacitor"));
});

test('a clock-in that fails reads today again, so a punch that was saved shows', async () => {
  const real = require('react/jsx-runtime');
  let take;
  const spy = make => (type, props, key) => {
    if (type === 'input' && props.type === 'file') take = props.onChange;
    return make(type, props, key);
  };
  const seen = { reload: 0, failed: 0 };
  globalThis.zzClock = seen;
  const { Page } = await load("export { default as Page } from './src/pages/FieldClockPage.tsx';", {
    '/useApi': 'export const refreshingCount = () => 0; export const subscribeRefreshing = () => () => {}; export const useApi = () => ({ data: { today: null, days: [], totals: { days: 0, minutes: 0, forgotten: 0 } }, loading: false, error: null, reload: () => { globalThis.zzClock.reload++; } });',
    '/lib/api': "export const api = { post: async () => { throw new Error('ZZTEST answer lost'); } }; export const notifyFailure = () => { globalThis.zzClock.failed++; }; export const errorMessage = () => '';",
    '/components/Toast': 'export const useToast = () => () => {};',
  }, { ...real, jsx: spy(real.jsx), jsxs: spy(real.jsxs) });
  draw(require('react').createElement(Page));
  assert.ok(take, 'the camera input is drawn');
  await take({ target: { files: [new File(['ZZTEST'], 'selfie.jpg', { type: 'image/jpeg' })] } });
  await new Promise(done => setTimeout(done, 50));
  assert.deepEqual(seen, { reload: 1, failed: 1 });
});

test('"go to my home screen" moves the router, not only the part after #', async () => {
  const { Closed, Lost } = await load(
    "export { default as Closed } from './src/components/ClosedScreen.tsx'; export { default as Lost } from './src/pages/NotDesignedPage.tsx';",
    { '/lib/session': "export const useSession = () => ({ user: { role: 'management' } });",
      '/lib/navigation': "export const findNav = () => null; export const homeFor = () => '/zztest-home';" });
  const { createElement } = require('react');
  for (const element of [createElement(Closed, { path: '/x' }), createElement(Lost)]) assert.match(draw(element), /href="\/zztest-home"/);
});

test('in the phone app a file link saves the file instead of replacing the app with it', async () => {
  const { FileRow } = await load("export { FileRow } from './src/components/Attachments.tsx';");
  const row = () => draw(require('react').createElement(FileRow, { file: { id: 'z', name: 'ZZTEST.jpg', href: '/api/documents/z/download' } }));
  const before = globalThis.window;
  try {
    globalThis.window = {};
    assert.doesNotMatch(row(), /download=""/);
    globalThis.window = { Capacitor: {} };
    assert.equal(row().match(/download=""/g).length, 2);
  } finally { globalThis.window = before; }
  for (const path of ['pages/FieldReceiptsPage', 'components/ops/JobMoney', 'pages/ItSupportPage', 'pages/StatementDetailPage', 'pages/OwnerPortalPage',
    'pages/OwnerIncomeReportPage', 'pages/owners/shared', 'pages/cleaning/OutsideBilling']) {
    const links = (await source(`src/${path}.tsx`)).split('\n').filter(l => /href=\{(`\/api\/|receiptFileHref|owedFileHref|a\.url)/.test(l));
    assert.ok(links.length, `${path} has its file links`);
    for (const line of links) assert.match(line, /download=\{window\.Capacitor \? '' : undefined\}/, path);
  }
  // A guest's attachment is on the booking site's own server, which the app cannot fetch: it stays a plain link.
  const { linkDownload } = await import('./linkDownload.ts');
  try {
    const location = { origin: 'https://erp.zztest.invalid' };
    const urls = ['/api/documents/z/download', `${location.origin}/a.jpg`, 'https://other.zztest.invalid/a.jpg',
      '//other.zztest.invalid/a.jpg', `${location.origin}.other.invalid/a.jpg`];
    globalThis.window = { Capacitor: {}, location };
    assert.deepEqual(urls.map(linkDownload), ['', '', undefined, undefined, undefined]);
    globalThis.window = { location };
    assert.deepEqual(urls.map(linkDownload), urls.map(() => undefined));
  } finally { globalThis.window = before; }
  const inbox = await source('src/pages/InboxPage.tsx');
  assert.equal(inbox.match(/href=\{a\.url\} download=\{linkDownload\(a\.url\)\}/g)?.length, 2);
});

test('"Forgot your PIN?" answers every number the same way and shows nothing of the worker', async () => {
  const Forgot = await import('../../functions/api/auth/forgot-pin.ts');
  const worker = { id: 'ZZ1', email: 'zztest@zztest.invalid', is_active: 1 };
  const answer = async account => {
    const unsafe = async sql => (/FROM users WHERE employee_id/.test(sql) ? (account ? [account] : [])
      : /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : []);
    const env = { TX: { unsafe, begin: fn => fn({ unsafe }) }, SESSION_SECRET: 'zztest' };
    const res = await Forgot.onRequestPost({ request: new Request('https://erp.zztest.invalid/api/auth/forgot-pin', { method: 'POST', body: '{"employeeId":"EMP-001"}' }), env, waitUntil: () => {} });
    return [res.status, await res.text()];
  };
  const unused = await answer(null);
  assert.deepEqual(unused, [200, (await answer({ ...worker, is_active: 0 }))[1]]);
  // Switched on: the same words, with or without an email of their own.
  assert.deepEqual(await answer(worker), unused);
  assert.doesNotMatch(unused[1], /@|phone|email/i);
});

test('"Forgot your PIN?" answers before the number is looked up, and records every number the same', async () => {
  const Forgot = await import('../../functions/api/auth/forgot-pin.ts');
  const recorded = [];
  let release;
  const held = new Promise(done => { release = done; });
  const unsafe = async (sql, args) => {
    if (/FROM users WHERE employee_id/.test(sql)) { await held; return []; }
    if (/INSERT INTO login_events/.test(sql)) recorded.push(args[6]);
    return /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
  };
  const env = { TX: { unsafe, begin: fn => fn({ unsafe }) }, SESSION_SECRET: 'zztest' };
  const after = [];
  const request = new Request('https://erp.zztest.invalid/api/auth/forgot-pin', { method: 'POST', body: '{"employeeId":"EMP-001"}' });
  // The account query is held open: the answer must not wait for it, nor for what follows it.
  const late = new Promise(done => setTimeout(done, 500, null));
  const res = await Promise.race([Forgot.onRequestPost({ request, env, waitUntil: p => after.push(p) }), late]);
  release();
  assert.equal(res?.status, 200);
  await Promise.all(after);
  assert.deepEqual(recorded, ['pin_requested']);
});

test('a forgotten PIN still reaches the office when something fails after the answer', async () => {
  const Forgot = await import('../../functions/api/auth/forgot-pin.ts');
  const account = { id: 'ZZ1', email: 'zztest@zztest.invalid', is_active: 1 };
  // `broken` fails each statement it matches, `times` times.
  const run = async (broken, times = Infinity) => {
    const seen = { recorded: 0, asked: 0 };
    const unsafe = async sql => {
      if (broken.test(sql) && times-- > 0) throw new Error('ZZTEST database');
      if (/FROM users WHERE employee_id/.test(sql)) return [account];
      if (/INSERT INTO login_events/.test(sql)) seen.recorded++;
      if (/INSERT INTO pin_requests/.test(sql)) seen.asked++;
      if (/p\.full_name/.test(sql)) return [{ p_user_id: account.id, is_active: 1 }];
      return /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
    };
    const env = { TX: { unsafe, begin: fn => fn({ unsafe }) }, SESSION_SECRET: 'zztest' };
    const after = [];
    const request = new Request('https://erp.zztest.invalid/api/auth/forgot-pin', { method: 'POST', body: '{"employeeId":"EMP-001"}' });
    const res = await Forgot.onRequestPost({ request, env, waitUntil: p => after.push(p) });
    await Promise.all(after);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { outcome: 'sent' });
    return seen;
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    // The staff list cannot be read; the reset link cannot be written; the office request fails once.
    assert.deepEqual(await run(/p\.full_name/), { recorded: 1, asked: 1 });
    assert.deepEqual(await run(/INSERT INTO password_reset_tokens/), { recorded: 1, asked: 1 });
    assert.deepEqual(await run(/INSERT INTO pin_requests/, 1), { recorded: 1, asked: 1 });
    // The account itself cannot be read: the number typed is still on the sign-in record.
    assert.deepEqual(await run(/FROM users WHERE employee_id/), { recorded: 1, asked: 0 });
  } finally { console.error = quiet; }
});

test('nothing on screen names another company, and Automations is not on the phone menu', async () => {
  for (const path of ['src/pages/workers/PayRules.tsx', 'src/pages/EmployeesPage.tsx']) {
    const words = (await source(path)).split('\n').filter(l => !/^\s*(\/\/|\/?\*|\{\/\*)/.test(l)).join('\n');
    assert.doesNotMatch(words, /Hookka/, path);
  }
  assert.match(await source('src/lib/navigation.ts'), /key: 'automations'[^}]*phone: false/);
});
