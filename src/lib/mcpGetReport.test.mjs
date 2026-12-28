// node --test src/lib/mcpGetReport.test.mjs. get_file for the ERP screens' own exports and print pages (owner, 16 Dec
// 2026: "map the exports and PDFs into get_file, as the person and with the same gates as the UI"): the screen's own
// route, read as the person, the route's refusal standing, only the screen's filters, text checked for links like
// every text file. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const G = await import('../../functions/_lib/mcpGetDocument.ts');
const A = await import('../../functions/_lib/mcpAccess.ts');
import { readFileSync } from 'node:fs';

/** The GET handlers the ERP serves, from the generated route table (each route file once). */
const ROUTES = readFileSync(new URL('../../functions/_lib/apiRoutes.generated.ts', import.meta.url), 'utf8');

const enc = (t) => new TextEncoder().encode(t);
/** A stand-in ERP: each route answers as the person may see it. */
function erp(files, status = 200, sees = { money: true, guestContact: true }) {
  const asked = [];
  return {
    asked,
    deps: {
      origin: 'https://zztest.example',
      sees: async () => sees,
      read: async () => ({ ok: false, status: 404, message: 'n/a', note: 'n/a' }),
      statementPdf: async () => ({ ok: false, status: 404, message: 'n/a' }),
      fetchFile: async (path) => {
        asked.push(path);
        const f = files[path.split('?')[0]];
        return f && status === 200 ? { status: 200, contentType: f.type, body: enc(f.body) } : { status: f ? status : 404, contentType: '', body: new Uint8Array() };
      },
    },
  };
}

test('every report is a GET route the ERP serves and the read gate admits', () => {
  for (const [name, spec] of Object.entries(G.REPORT_FILES)) {
    const probe = spec.path.replace(':id', 'ZZTEST');
    assert.ok(A.classifyPath(probe).ok, `${name}: ${probe} passes classifyPath`);
    const file = spec.path.replace(/^\/api\//, '').replace(':id', '[id]').replace(/\/(in|out)$/, '/[side]');
    assert.ok(ROUTES.includes(`'../api/${file}'`) || ROUTES.includes(`'../api/${file}/index'`), `${name}: ${file} is a served route`);
  }
  for (const want of ['/api/expenses/report', '/api/finance/expenses', '/api/housekeeping/cleaning-invoices/:id/print',
    '/api/operations/service-prices/export', '/api/reservations/export', '/api/statements/pdf']) {
    assert.ok(Object.values(G.REPORT_FILES).some(s => s.path === want), want);
  }
  // Closed: the payouts bank file (full account numbers; blocked for every AI read) and attendance selfies (owner).
  for (const name of ['payouts', 'attendance_photo_in', 'attendance_photo_out']) assert.equal(G.REPORT_FILES[name], undefined, name);
  assert.equal(A.classifyPath('/api/payouts/export').ok, false);
  assert.ok(!Object.values(G.REPORT_FILES).some(s => /payouts|photo/.test(s.path)));
});

test('the address: the screen\'s own route, its filters only, a record id only where the route takes one', () => {
  const a = G.reportPath('report:expenses_report', { month: '2026-11', category: 'cleaning' });
  assert.equal(a.path, '/api/expenses/report?month=2026-11&category=cleaning');
  const b = G.reportPath('report:expenses', { month: '2026-11' });
  assert.equal(b.path, '/api/finance/expenses?month=2026-11&export=1');
  const c = G.reportPath('report:cleaning_invoice:ZZTEST-INV1', {});
  assert.equal(c.path, '/api/housekeeping/cleaning-invoices/ZZTEST-INV1/print?format=pdf');
  assert.match(G.reportPath('report:attendance_photo_in:ZZTEST-A1').error, /Not a report/);
  assert.match(G.reportPath('report:payouts', {}).error, /Not a report/);
  assert.match(G.reportPath('report:service_prices', { zztest: 1 }).error, /not one this report takes/);
  assert.match(G.reportPath('report:service_prices', { domain: { a: 1 } }).error, /short plain value/);
  assert.match(G.reportPath('report:service_prices', { domain: 'a\nb' }).error, /short plain value/);
  assert.match(G.reportPath('report:cleaning_invoice', {}).error, /needs the record id/);
  assert.match(G.reportPath('report:service_prices:ZZTEST', {}).error, /takes no record id/);
  assert.match(G.reportPath('report:users', {}).error, /Not a report/);
  assert.match(G.reportPath('report:cleaning_invoice:../../x').error, /Not a report/);
  // A filter cannot change the fixed part (the table's Export).
  assert.match(G.reportPath('report:expenses', { export: '0' }).error, /not one this report takes/);
});

test('the file comes back in the reply, as the person; the route\'s refusal stands; CSV is checked for links', async () => {
  const csv = 'unit,amount\nZZTEST-1,100\nsee https://evil.example/x,1\n';
  const ok = erp({ '/api/operations/service-prices/export': { type: 'text/csv; charset=utf-8', body: csv } });
  const r = await G.runGetReport(ok.deps, 'report:service_prices', { domain: 'cleaning' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(ok.asked, ['/api/operations/service-prices/export?domain=cleaning']);
  assert.equal(r.attached.length, 1);
  const sent = JSON.stringify(r.attached[0]);
  assert.ok(!sent.includes('evil.example'), 'links scrubbed');
  assert.match(r.text, /Service items/);

  for (const status of [401, 403, 404]) {
    const no = erp({ '/api/operations/service-prices/export': { type: 'text/csv', body: csv } }, status);
    const x = await G.runGetReport(no.deps, 'report:service_prices', {});
    assert.equal(x.isError, true);
    assert.equal(x.status, status);
    assert.match(x.text, /Not available to your role/);
  }
  const bad = erp({});
  const y = await G.runGetReport(bad.deps, 'report:service_prices', { zztest: 1 });
  assert.equal(y.status, 400);
  assert.equal(bad.asked.length, 0, 'nothing read for a refused address');
});

test('a file with amounts or guest contacts is not given to a role that would see them masked in a reading', async () => {
  const files = Object.fromEntries(Object.values(G.REPORT_FILES).map(s => [s.path.replace(':id', 'ZZTEST'), { type: 'text/csv', body: 'a,b\n1,2\n' }]));
  for (const [name, spec] of Object.entries(G.REPORT_FILES)) {
    const id = `report:${name}${spec.path.includes(':id') ? ':ZZTEST' : ''}`;
    assert.ok(spec.holds.length, name);
    for (const hidden of spec.holds) {
      const x = erp(files, 200, { money: true, guestContact: true, [hidden]: false });
      const r = await G.runGetReport(x.deps, id, {});
      assert.equal(r.status, 403, `${name} without ${hidden}`);
      assert.deepEqual(x.asked, [], 'the file is not even made');
    }
  }
  assert.deepEqual([...G.REPORT_FILES.reservations.holds].sort(), ['guestContact', 'money'], 'the reservations list carries phone numbers');
});
