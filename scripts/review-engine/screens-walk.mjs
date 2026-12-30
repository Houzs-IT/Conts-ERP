// The phone-size browser walk of the review copy, part of screens-check.mjs. It serves the built engine screens on this
// machine, holds them in a frame the way Property OS does, signed in as the reviewer, and opens every screen in a
// 390 by 844 headless Chrome. A screen fails when it shows a refusal or an error, shows its empty message, or does not
// show the invented record it should (screens.mjs, WALK). The browser can reach this machine only.
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REFUSED, WALK } from './screens.mjs';

/** The listed screens that the app's own menu filter hides from the signed-in person: its registry and filter
 *  (components/Sidebar.tsx, navFilter.ts) run over what /api/auth/me answers. */
export async function menuHidden(frontend, engineUrl, headers, screens) {
  const { build } = await import('esbuild');
  const out = await build({
    stdin: { contents: "export { NAV_TABS } from './src/components/Sidebar'; export { makeNavFilter } from './src/components/navFilter';", resolveDir: frontend, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error', jsx: 'automatic', mainFields: ['module', 'main'],
    tsconfig: path.join(frontend, 'tsconfig.app.json'), define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty', '.module.css': 'empty', '.png': 'empty', '.svg': 'empty' },
  });
  const { NAV_TABS, makeNavFilter } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
  const res = await fetch(`${engineUrl}/api/auth/me`, { headers });
  if (res.status !== 200) return [`/api/auth/me answered ${res.status}`];
  const { user } = await res.json();
  const every = user.permissions.includes('*');
  const filter = makeNavFilter({ user, can: (p) => every || user.permissions.includes(p), pageAccess: (p) => (every ? 'full' : user.page_access?.[p] ?? 'none') });
  const addresses = (tabs) => tabs.filter(Boolean).flatMap((t) => [t.to, ...addresses(t.children ?? [])]);
  const all = new Set(addresses(NAV_TABS));
  const shown = new Set(addresses(NAV_TABS.map(filter)));
  return screens.filter((s) => all.has(s) && !shown.has(s)).map((s) => `${s}: the app's menu hides it from the reviewer`);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FRAME = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style><iframe></iframe>`;

/** The built screens, with /api sent on to the engine. */
async function serve(dist, engineUrl) {
  const engine = new URL(engineUrl);
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      const to = request({ host: engine.hostname, port: engine.port, method: req.method, path: req.url, headers: { ...req.headers, host: engine.host } }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      });
      to.on('error', () => { res.writeHead(502); res.end(); });
      return req.pipe(to);
    }
    const name = req.url.split('?')[0];
    if (name === '/__frame') return res.writeHead(200, { 'content-type': MIME['.html'] }).end(FRAME);
    let file = path.join(dist, path.normalize(name));
    if (!file.startsWith(dist) || name === '/' || !existsSync(file) || !path.extname(file)) file = path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

async function browser(chromeBin) {
  const profile = mkdtempSync(path.join(tmpdir(), 'review-walk-'));
  // Port 0: Chrome picks a free one and writes it into its profile folder.
  const chrome = spawn(chromeBin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  chrome.on('error', () => {});
  let port;
  for (let i = 0; i < 150 && !port; i++) {
    await sleep(200);
    try { port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ }
  }
  if (!port) throw new Error(`no browser at ${chromeBin} (set CHROME)`);
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map();
  const inflight = new Set();
  const bad = [];
  let seq = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) return waiting.get(m.id)?.(m);
    if (m.method === 'Network.requestWillBeSent') inflight.add(m.params.requestId);
    if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') inflight.delete(m.params.requestId);
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) bad.push(`${m.params.response.status} ${new URL(m.params.response.url).pathname}`);
    return undefined;
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, (m) => { waiting.delete(id); if (m.error) reject(new Error(`${method} ${m.error.message}`)); else resolve(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (const d of ['Page', 'Runtime', 'Network']) await send(`${d}.enable`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'script failed');
    return r.result.value;
  };
  // What is written in boxes is on screen too, and innerText leaves it out.
  const text = () => js(`(() => { const b = document.querySelector('iframe')?.contentDocument?.body; return b ? [b.innerText, ...[...b.querySelectorAll('input,textarea')].map((e) => e.value)].filter(Boolean).join('\\n') : ''; })()`);
  /** Waits until nothing is loading and the words on screen have stopped changing. */
  const settle = async () => {
    let last = null;
    for (let i = 0, quiet = 0; i < 150; i++) {
      await sleep(200);
      const now = await text();
      quiet = !inflight.size && now === last && now.trim().length > 20 ? quiet + 1 : 0;
      last = now;
      if (quiet >= 6) return now;
    }
    return last ?? '';
  };
  return {
    bad, js, settle, send,
    async open(url) { await send('Page.navigate', { url }); inflight.clear(); },
    async close() {
      ws.close();
      const gone = new Promise((r) => (chrome.exitCode === null ? chrome.once('exit', r) : r()));
      chrome.kill();
      await gone;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** `session` is what the engine's sign-on answered. Returns what is wrong, one line each. `outDir` keeps each screen's
 *  words and picture, for looking at them. */
export async function walkScreens({ dist, engineUrl, session, chromeBin, outDir = null }) {
  const site = await serve(dist, engineUrl);
  const view = await browser(chromeBin);
  const failures = [];
  if (outDir) mkdirSync(outDir, { recursive: true });
  const keep = async (name, words) => {
    if (!outDir) return;
    const file = path.join(outDir, name.replace(/[^a-z0-9]+/gi, '_'));
    writeFileSync(`${file}.txt`, words);
    writeFileSync(`${file}.png`, Buffer.from((await view.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const judge = (label, words, { show, empty }) => {
    const refused = words.match(REFUSED);
    if (refused) failures.push(`${label}: shows "${refused[0]}"`);
    const bare = empty && words.match(empty);
    if (bare) failures.push(`${label}: shows its empty message "${bare[0]}"`);
    if (!show.test(words)) failures.push(`${label}: does not show ${show} (${words.replace(/\s+/g, ' ').slice(0, 160)})`);
  };
  try {
    for (const [screen, expect] of Object.entries(WALK)) {
      const handOver = Buffer.from(JSON.stringify({ t: session.token, sp: session.session_pass, p: screen })).toString('base64url');
      await view.open(`${site.url}/__frame`);
      for (let i = 0; i < 100 && !(await view.js('location.pathname === "/__frame" && !!document.querySelector("iframe")').catch(() => false)); i++) await sleep(100);
      view.bad.length = 0;
      await view.js(`document.querySelector('iframe').src = '/#conts=${handOver}'`);
      const words = await view.settle();
      await keep(screen, words);
      judge(screen, words, expect);
      for (const [tab, more] of Object.entries(expect.tabs ?? {})) {
        const tapped = await view.js(`(() => { const d = document.querySelector('iframe').contentDocument; const el = [...d.querySelectorAll('button,a,[role=tab]')].filter((e) => e.getBoundingClientRect().width && e.innerText.trim().replace(/\\s+/g, ' ') === ${JSON.stringify(tab)}).at(-1); el?.click(); return !!el; })()`);
        if (!tapped) { failures.push(`${screen}: no tab "${tab}"`); continue; }
        const after = await view.settle();
        await keep(`${screen} ${tab}`, after);
        judge(`${screen}, tab ${tab}`, after, more);
      }
      for (const line of new Set(view.bad)) failures.push(`${screen}: the screen's own call answered ${line}`);
      // After the line above: an exhibition project's page asks the renovation API first and is told 404.
      for (const [row, more] of Object.entries(expect.opens ?? {})) {
        const tapped = await view.js(`(() => { const d = document.querySelector('iframe').contentDocument; const el = [...d.querySelectorAll('body *')].filter((e) => !e.children.length && e.getBoundingClientRect().width && e.textContent.trim() === ${JSON.stringify(row)}).at(-1); el?.click(); return !!el; })()`);
        if (!tapped) { failures.push(`${screen}: nothing to tap called "${row}"`); continue; }
        const after = await view.settle();
        await keep(`${screen} ${row}`, after);
        judge(`${screen}, after ${row}`, after, more);
      }
    }
  } finally {
    await view.close();
    site.close();
  }
  return failures;
}
