// node --test src/lib/menuPathFor.test.mjs. The sidebar a finance screen opens under (src/lib/scmEngine.ts menuPathFor):
// a record opened from a page stays under that page's side (chew, 19 Nov 2026: a purchase invoice opened from Finance →
// AP invoices must not move the sidebar to Dream Crafter).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { menuPathFor } = await import('./scmEngine.ts');

test('a purchase invoice opened from Finance → Supplier bills stays under Supplier bills', () => {
  assert.equal(menuPathFor('/scm/purchase-invoices/abc', '/finance/ap-invoices'), '/finance/ap-invoices');
});

test('from Procurement it is under Purchase invoices, as before', () => {
  assert.equal(menuPathFor('/scm/purchase-invoices/abc', '/procurement/purchase-invoices'), '/procurement/purchase-invoices');
});

test('a screen both sides hold keeps the side open now', () => {
  assert.equal(menuPathFor('/scm/payment-vouchers/x', '/finance/ap-invoices'), '/finance/payment-vouchers');
  assert.equal(menuPathFor('/scm/payment-vouchers/x', '/supply/finance/ap-invoices'), '/supply/finance/payment-vouchers');
});

const { engineAddress } = await import('./scmEngine.ts');

test('a menu on its own screen keeps a bare address', () => {
  assert.equal(engineAddress('/sales/orders', '/scm/sales-orders'), '/sales/orders');
  assert.equal(engineAddress('/finance/journal-entries', '/scm/accounting?tab=je'), '/finance/journal-entries');
});

test('an open record is a path under its menu, and anything else goes into ?engine=', () => {
  assert.equal(engineAddress('/sales/orders', '/scm/sales-orders/abc-1'), '/sales/orders/abc-1');
  assert.equal(engineAddress('/sales/orders', '/scm/sales-orders/abc-1?tab=lines'), '/sales/orders?engine=%2Fscm%2Fsales-orders%2Fabc-1%3Ftab%3Dlines');
  assert.equal(engineAddress('/finance/journal-entries', '/scm/accounting?tab=je&id=7'), '/finance/journal-entries?engine=%2Fscm%2Faccounting%3Ftab%3Dje%26id%3D7');
});

// A link opened in a new tab from inside the engine's frame (finance, 14 Dec 2026: a sales order from Bank statements
// showed the sign-in page) comes to /engine?path=…, and opens under its menu item.
const { engineOpenAddress } = await import('./scmEngine.ts');

test('a sales order opened in a new tab opens under Sales orders', () => {
  assert.equal(engineOpenAddress('/scm/sales-orders/TC-SO-2511-005'), '/sales/orders/TC-SO-2511-005');
});

test('a screen that is a menu item itself opens as that menu item', () => {
  assert.equal(engineOpenAddress('/scm/sales-orders'), '/sales/orders');
});

test('anything that is not an engine screen opens nothing', () => {
  assert.equal(engineOpenAddress('//evil.example/x'), null);
  assert.equal(engineOpenAddress('https://evil.example/scm/sales-orders'), null);
  assert.equal(engineOpenAddress('/no-such-screen'), null);
  assert.equal(engineOpenAddress(null), null);
});

const { ENGINE_PATH, engineScreenAt } = await import('./scmEngine.ts');

test('a record address opens that record under its menu', () => {
  assert.deepEqual(engineScreenAt('/procurement/purchase-orders/TC-PO-2612-087', ''), { menu: '/procurement/purchase-orders', enginePath: '/scm/purchase-orders/TC-PO-2612-087' });
  assert.deepEqual(engineScreenAt('/finance/payment-vouchers/TC-PV-2612-007', ''), { menu: '/finance/payment-vouchers', enginePath: '/scm/payment-vouchers/TC-PV-2612-007' });
});

test('an old ?engine= link still opens its record', () => {
  assert.deepEqual(engineScreenAt('/procurement/purchase-orders', '?engine=%2Fscm%2Fpurchase-orders%2FTC-PO-2612-087'), { menu: '/procurement/purchase-orders', enginePath: '/scm/purchase-orders/TC-PO-2612-087' });
  assert.deepEqual(engineScreenAt('/procurement/purchase-orders', '?engine=%2F%2Fevil.example'), { menu: '/procurement/purchase-orders', enginePath: '/scm/purchase-orders' });
});

test('a menu with its own screen under another menu keeps its own address', () => {
  assert.deepEqual(engineScreenAt('/procurement/racks', ''), { menu: '/procurement/racks', enginePath: '/scm/warehouses/racks' });
  assert.equal(engineAddress('/procurement/warehouses', '/scm/warehouses/racks'), '/procurement/warehouses/racks');
  assert.equal(engineAddress('/mail', '/mail-center/mailboxes'), '/mail?engine=%2Fmail-center%2Fmailboxes');
});

test('a trailing slash, an encoded slash or a menu with a query opens no record', () => {
  assert.equal(engineScreenAt('/procurement/purchase-orders/', ''), null);
  assert.equal(engineScreenAt('/procurement/purchase-orders/OB%2F12', ''), null);
  assert.equal(engineScreenAt('/finance/journal-entries/7', ''), null);
  assert.equal(engineScreenAt('/no-such-screen/x', ''), null);
});

test('every record address built under every menu opens the same menu and record', () => {
  for (const [menu, listPath] of Object.entries(ENGINE_PATH)) {
    for (const enginePath of [listPath, `${listPath}/TC-DOC-2612-001`, `${listPath}/new`, `${listPath}/a/b`]) {
      const address = engineAddress(menu, enginePath);
      const [pathname, search = ''] = address.split(/(?=\?)/);
      assert.deepEqual(engineScreenAt(pathname, search), { menu, enginePath }, address);
    }
  }
});

test('no page of this app is taken for an engine record', async () => {
  const { readFile } = await import('node:fs/promises');
  const appSource = await readFile(new URL('../App.tsx', import.meta.url), 'utf8');
  const ownPages = [...appSource.matchAll(/path="(\/[^"*]+)"/g)].map((match) => match[1]).filter((path) => !(path in ENGINE_PATH));
  for (const page of ownPages) assert.equal(engineScreenAt(page.replace(/:[a-zA-Z]+/g, 'x'), ''), null, page);
});
