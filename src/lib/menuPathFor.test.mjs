// node --test src/lib/menuPathFor.test.mjs. The sidebar a finance screen opens under (src/lib/scmEngine.ts menuPathFor):
// a record opened from a page stays under that page's side (chew, 19 Nov 2026: a purchase invoice opened from Finance →
// AP invoices must not move the sidebar to Dream Crafter).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { menuPathFor } = await import('./scmEngine.ts');

test('a purchase invoice opened from Finance → AP invoices stays under AP invoices', () => {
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

test('an open record goes into ?engine= so a refresh or a shared link reopens it', () => {
  assert.equal(engineAddress('/sales/orders', '/scm/sales-orders/abc-1'), '/sales/orders?engine=%2Fscm%2Fsales-orders%2Fabc-1');
  assert.equal(engineAddress('/finance/journal-entries', '/scm/accounting?tab=je&id=7'), '/finance/journal-entries?engine=%2Fscm%2Faccounting%3Ftab%3Dje%26id%3D7');
});

// A link opened in a new tab from inside the engine's frame (finance, 14 Dec 2026: a sales order from Bank statements
// showed the sign-in page) comes to /engine?path=…, and opens under its menu item.
const { engineOpenAddress } = await import('./scmEngine.ts');

test('a sales order opened in a new tab opens under Sales orders', () => {
  assert.equal(engineOpenAddress('/scm/sales-orders/TC-SO-2511-005'), '/sales/orders?engine=%2Fscm%2Fsales-orders%2FTC-SO-2511-005');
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
