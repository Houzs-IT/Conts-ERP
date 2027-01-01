// node --test src/lib/dayInMalaysia.test.mjs. A day shown from a stored UTC time is the Malaysian day: from 00:00 to 08:00
// Malaysia time the first ten letters of the UTC time are the day before. The real screens are drawn and the real
// handlers called at 15:59, 16:01 and 23:30 UTC. Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { dayInMalaysia } = await import('./format.ts');
const { toCsv, toXlsx } = await import('./export.ts');
const { owedItems } = await import('./invoiceOwed.ts');

/** [stored UTC time, its Malaysian day]. */
const TIMES = [
  ['2026-12-26T15:59:00.000Z', '2026-12-26'],
  ['2026-12-26T16:01:00.000Z', '2026-12-27'],
  ['2026-12-26T23:30:00.000Z', '2026-12-27'],
];

test('the helper: a UTC time gives its Malaysian day; a plain day or a Malaysian time keeps its own', () => {
  for (const [at, day] of TIMES) assert.equal(dayInMalaysia(at), day, at);
  for (const at of ['2026-12-26', '2026-12-26T00:30:00+08:00', '2026-12-26T23:30:00+08:00', '2026-12-26T23:30']) assert.equal(dayInMalaysia(at), '2026-12-26', at);
  assert.equal(dayInMalaysia('2026-12-26T23:30:00.123456+00:00'), '2026-12-27');
  assert.equal(dayInMalaysia('2026-12-26 23:30:00'), '2026-12-27');
  assert.equal(dayInMalaysia(''), '');
});

/* ---------- screens ---------- */

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
/** What a page file holds, its unexported parts too, built with the esbuild vite ships. `useApi` answers from globalThis.zzApi. */
async function load(file, names) {
  const { build } = await import('esbuild');
  const { outputFiles: [bundle] } = await build({
    stdin: { contents: `${readFileSync(root + file, 'utf8')}\nexport { ${names.map(n => `${n} as zz${n}`).join(', ')} };`, resolveDir: root + file.replace(/\/[^/]+$/, ''), loader: 'tsx' },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'import.meta.env.DEV': 'false' },
    plugins: [{ name: 'stubs', setup(b) {
      const stubs = {
        '/useApi': 'export const refreshingCount = () => 0; export const subscribeRefreshing = () => () => {}; export const useApi = p => ({ data: p ? globalThis.zzApi(p) : null, loading: false, error: null, reload() {} });',
        '/lib/session': "export const useSession = () => ({ user: { role: 'management' } });",
        '/Toast': 'export const useToast = () => () => {};',
        'react-dom': 'export const createPortal = node => node; export const flushSync = run => run();',
      };
      const stub = p => Object.keys(stubs).find(end => p.endsWith(end));
      b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onResolve({ filter: /.*/ }, a => (stub(a.path) ? { path: a.path, namespace: 'stub' } : undefined));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js', contents: stubs[stub(a.path)] ?? 'export default {}; export const icons = {};' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);
  return module.exports;
}
const draw = (Part, props, url = '/') => {
  const { createElement } = require('react');
  const { MemoryRouter } = require('react-router-dom');
  const { window, document } = globalThis, error = console.error;
  // React's note that useLayoutEffect does nothing in a server draw, once per draw.
  console.error = (...a) => { if (!/useLayoutEffect does nothing/.test(String(a[0]))) error(...a); };
  Object.assign(globalThis, { window: {}, document: { body: {} } });
  try { return require('react-dom/server').renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(Part, props))); }
  finally { Object.assign(globalThis, { window, document }); console.error = error; }
};
const phoneDay = day => `${Number(day.slice(8))} Dec`;

test('field app: the day a repair was finished or closed, a file was added and money was asked for', async () => {
  const { zzRepairSheet } = await load('src/pages/FieldRepairsPage.tsx', ['RepairSheet']);
  const { zzRequestCard } = await load('src/pages/FieldReceiptsPage.tsx', ['RequestCard']);
  for (const [at, day] of TIMES) {
    const sheet = (job, files = []) => {
      const detail = { mine: true, mayPick: false, media: [], access: [], notes: [], files,
        job: { id: 'zz', unitId: 'u', unitNumber: 'ZZ-1', propertyName: 'ZZTEST', buildingId: 'b', addressLine: '', title: 'ZZTEST tap', detail: null, category: 'plumbing',
          urgency: 'normal', state: 'in_progress', source: 'staff', reportedAt: '2026-12-01T02:00:00Z', reporter: null, assigneeName: null, startedAt: null, endedAt: null,
          resolvedAt: null, blocksUnit: false, waitingForOwner: false, beforeCount: 0, afterCount: 0, documentCount: 0, windows: [], ...job } };
      globalThis.zzApi = path => (path.startsWith('/field/repairs/') ? detail : null);
      return draw(zzRepairSheet, { id: 'zz', onClose() {}, onChanged() {}, onPicked() {}, onDropped() {} });
    };
    const only = (html, what) => assert.deepEqual([...new Set(html.match(/\b2[67] Dec\b/g))], [phoneDay(day)], `${what} ${at}`);
    only(sheet({ startedAt: '2026-12-02T02:00:00Z', endedAt: at }), 'finished');
    only(sheet({ state: 'resolved', resolvedAt: at }), 'closed');
    for (const kind of ['pod', 'invoice']) only(sheet({}, [{ id: 'f', kind, url: '/x', fileName: 'ZZTEST.pdf', byteSize: 1, uploadedAt: at, uploader: null }]), kind);
    only(draw(zzRequestCard, { q: { payeeName: 'ZZTEST', amountSen: 100, createdAt: at, status: 'SUBMITTED' } }), 'asked');
  }
});

test('office: contractor claims, the unit move note and a table filtered by day', async () => {
  const { zzbilledOn } = await load('src/pages/finance/ContractorClaims.tsx', ['billedOn']);
  const { StayMoveDialog } = await load('src/pages/StayMoveDialog.tsx', ['SplitRow']);
  const { zzDataTable } = await load('src/components/DataTable.tsx', ['DataTable']);
  assert.equal(zzbilledOn({ billingDate: '2026-11-30', finishedAt: TIMES[2][0] }), '2026-11-30');
  assert.equal(zzbilledOn({ billingDate: null, finishedAt: null }), null);
  for (const [at, day] of TIMES) {
    assert.equal(zzbilledOn({ billingDate: null, finishedAt: at }), day, at);
    const stay = { id: 's', unitId: 'u', unitName: 'ZZ-1', guestName: 'ZZTEST', checkIn: '2026-12-10', checkOut: '2026-12-12', nights: 2, amount: 200, channel: 'Direct', reference: null };
    globalThis.zzApi = path => (path.endsWith('/unit-move') ? { stay, move: { movedOn: '2026-12-11', fromName: 'ZZ-1', toName: 'ZZ-2', by: 'ZZTEST', at, note: null } } : null);
    assert.ok(draw(StayMoveDialog, { stayId: 's', onClose() {}, onDone() {} }).includes(`Moved by ZZTEST on ${day.slice(8)}/12.`), at);
    const table = on => draw(zzDataTable, { id: 'zz', rows: [{ id: '1', name: 'ZZROW', at }], rowKey: r => r.id,
      columns: [{ key: 'name', label: 'Name', value: r => r.name }, { key: 'at', label: 'Asked on', type: 'date', value: r => r.at }] }, `/?f.at=${on}~${on}`);
    assert.match(table(day), /ZZROW/, at);
    assert.doesNotMatch(table(day === '2026-12-26' ? '2026-12-27' : '2026-12-26'), /ZZROW/, at);
  }
});

test('exports and the formal invoice list give the day the screen shows', () => {
  const cols = [{ label: 'Asked on', kind: 'date' }];
  const sheet = at => Buffer.from(toXlsx(cols, [[at]])).toString('latin1');
  for (const [at, day] of TIMES) {
    assert.equal(toCsv(cols, [[at]]).trim().split('\r\n')[1], day, at);
    assert.ok(sheet(at).includes(`<v>${(Date.parse(day) - Date.UTC(1899, 11, 30)) / 864e5}</v>`), at);
    const q = { id: 'Q', requestNo: 'ZZTEST', createdAt: at, payeeName: 'ZZTEST', lines: [], files: [], amountSen: 1, formalInvoice: { state: 'OWED' } };
    assert.equal(owedItems({ requests: [q], receipts: [] })[0].on, day, at);
  }
});

/* ---------- server replies ---------- */

const { signSession } = await import('../../functions/_lib/auth.ts');
let seq = 0;
async function call(file, rowsFor) {
  const { onRequestGet } = await import(`../../functions/api/${file}`);
  const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async sql => rowsFor(sql) ?? [] } };
  const token = await signSession(env.SESSION_SECRET, { userId: `zz-day-${++seq}`, email: 'zz@zztest.invalid', role: 'management', kind: 'management', fullName: 'ZZTEST' }, 1, 1);
  const res = await onRequestGet({ request: new Request('https://erp.zztest.invalid/api/x?ownerId=zz-o', { headers: { cookie: `tc_session=${token}` } }), env, params: {}, waitUntil: () => {} });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body;
}

test('server: owner documents, property health, access codes, the penalty job picker and a review reply', async () => {
  const { findJobs } = await import('../../functions/_lib/penalties.ts');
  const { reviewOut } = await import('../../functions/_lib/reviews.ts');
  const owner = sql => (/FROM owners WHERE id/.test(sql) ? [{ id: 'zz-o', display_name: 'ZZTEST' }] : null);
  for (const [at, day] of TIMES) {
    const docs = await call('owner/documents.ts', sql => owner(sql)
      ?? (/FROM owner_statements/.test(sql) ? [{ id: 's', period_start: '2026-11-01', state: 'sent', finalised_at: at, generated_at: at }]
        : /FROM documents/.test(sql) ? [{ id: 'f', kind: 'invoice', file_name: 'ZZTEST.pdf', byte_size: 1, created_at: at }] : null));
    assert.deepEqual(docs.data.map(d => d.issuedAt), [day, day], at);
    const health = await call('owner/property-health.ts', sql => owner(sql) ?? (/FROM maintenance_issues/.test(sql) ? [{ id: 'm', reported_at: at, resolved_at: at }] : null));
    assert.deepEqual([health.issues[0].reportedAt, health.issues[0].resolvedAt], [day, day], at);
    const codes = await call('access-credentials/index.ts', sql => (/FROM access_credentials a/.test(sql) ? [{ id: 'a', secret: 'ZZTEST', revealed_at: at }] : null));
    assert.equal(codes.data[0].lastRevealedAt, day, at);
    // The stand-in database answers as Postgres would: the whole stored time, or its first ten letters when the SQL cuts it.
    const jobs = await findJobs({ TX: { unsafe: async sql => [{ id: 'j', unit: 'ZZ-1', title: 'ZZTEST', people: null, day: /substr\(COALESCE/.test(sql) ? at.slice(0, 10) : at }] } }, 'zz');
    assert.deepEqual(jobs.map(j => j.date), [day, day], at);
    assert.equal(reviewOut({ id: 'v', channel: 'airbnb', rating: 5, reviewed_at: '2026-12-01', replied_at: at }).repliedAt, day, at);
  }
});

test('server: an invoice issued on the check-in day no longer asks for the balance before check-in', async () => {
  const { renderDocument } = await import('../../functions/_lib/guestDocumentPdf.ts');
  const { guestDocumentPdf } = await import('../../functions/_lib/guestDocumentPdfFile.ts');
  const { PDFPage } = await import('pdf-lib');
  for (const [at, day] of TIMES) {
    const snap = { docType: 'invoice', docNo: 'ZZTEST-1', issuedAt: at, issuedBy: 'ZZTEST', company: { legalName: 'ZZTEST', companyNumber: '0', address: 'ZZTEST', phone: '+60 3-0000 0000', email: 'zz@zztest.invalid', logo: '' },
      guest: { name: 'ZZTEST', email: null, phone: null }, lines: [{ label: 'Room', amount: 100 }], total: 100, paidToDate: 0, balance: 100, note: null,
      booking: { id: 'r', ref: 'ZZ', channel: 'direct', channelLabel: 'Direct', unit: 'ZZ-1', address: null, checkIn: '2026-12-27', checkOut: '2026-12-28', nights: 1, guests: 1 } };
    const before = day < '2026-12-27';
    const html = await renderDocument(snap, null);
    assert.equal(/is due before check-in/.test(typeof html === 'string' ? html : await html.text()), before, at);
    const drawn = [], real = PDFPage.prototype.drawText;
    PDFPage.prototype.drawText = function (t, o) { drawn.push(t); return real.call(this, t, o); };
    try { await guestDocumentPdf(snap, null); } finally { PDFPage.prototype.drawText = real; }
    assert.equal(/due before check-in/.test(drawn.join(' ')), before, at);
  }
});

test('AI Connector: the days in its answers', async () => {
  const { searchResults } = await import('../../functions/_lib/mcpQuick.ts');
  const { pickHit } = await import('../../functions/_lib/mcpGetDocument.ts');
  const { reservationFlow } = await import('../../functions/_lib/mcpActions.ts');
  const { summarisePace } = await import('../../functions/_lib/mcpConts4.ts');
  const { summarisePayables, summariseStatements } = await import('../../functions/_lib/mcpMore.ts');
  for (const [at, day] of TIMES) {
    const hits = [{ kind: 'maintenance', id: 'm', label: 'ZZTEST', date: at }];
    assert.match(searchResults(hits, 'https://zz').results[0].title, new RegExp(day), at);
    assert.equal(pickHit(hits, 'ZZTEST').hit.date, day, at);
    const flow = reservationFlow({ origin: '', reservation: { id: 'r', documents: [{ id: 'd', type: 'invoice', docNo: 'ZZTEST', issuedAt: at }] }, payments: null, unit: null, statements: [], refused: [] });
    assert.ok(JSON.stringify(flow).includes(`"date":"${day}"`), at);
    const pace = summarisePace('2027-01-03', { start: '2027-01-03', asOf: '2027-01-03', rows: [{ createdAt: at }], truncated: false }, null, null);
    assert.equal(pace.pickup.bookedLast7Days, day === '2026-12-27' ? 1 : 0, at);
    const owed = summarisePayables('2027-01-03', '', [], { data: [{ payee: 'ZZTEST', finishedAt: at, amount: 100, paidOn: null }] });
    assert.ok(JSON.stringify(owed).includes(`"billed":"${day}"`), at);
    assert.equal(summariseStatements('', { data: [{ id: 's', state: 'sent', ownerName: 'ZZTEST', sentAt: at }] }).sent[0].sentAt, day, at);
  }
});

test('System health: the day the last reservation came in', async () => {
  const { measureHealth } = await import('../../functions/_lib/systemHealth.ts');
  const real = globalThis.fetch;
  // No network: every outside call is answered here.
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ attributes: { callback_url: 'https://erp.zztest.invalid/api/integrations/channex-webhook', is_active: true } }] }), { status: 200 });
  try {
    for (const [at, day] of TIMES) {
      const env = { CHANNEX_API_KEY: 'zztest', CHANNEX_WEBHOOK_SECRET: 'zztest', TX: { unsafe: async sql => (/max\(created_at\) AS at FROM reservations/.test(sql) ? [{ at }] : []) } };
      assert.ok(JSON.stringify(await measureHealth(env, 'https://erp.zztest.invalid', 'message')).includes(`Last reservation in ${day}`), at);
    }
  } finally { globalThis.fetch = real; }
});
