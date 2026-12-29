// The row of open pages under the top bar (chew, 20 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { visit, close, pageOf, tabKey, dedupe, MAX_TABS, isFinancePage, claimTabs, readTabs, writeTabs, forgetEngineRecord, renameRecord, documentNo } = await import('./pageTabs.ts');

test('a new page goes on the end; the same page with another query keeps its place and takes the query', () => {
  let t = visit([], '/finance/payment-requests', 'Payment requests', 1);
  t = visit(t, '/sales/invoices', 'Sales invoices', 2);
  t = visit(t, '/finance/payment-requests?tab=utilities', 'Payment requests', 3);
  assert.deepEqual(t.map(x => x.path), ['/finance/payment-requests?tab=utilities', '/sales/invoices']);
  assert.equal(pageOf('/a/b/?x=1#y'), '/a/b');
});

test('past the limit the tab used longest ago goes, never the one being opened', () => {
  let t = [];
  for (let i = 0; i < MAX_TABS; i++) t = visit(t, `/p/${i}`, `P${i}`, i + 10);
  t = visit(t, '/p/0', 'P0', 100); // used again, so /p/1 is now the oldest
  t = visit(t, '/p/new', 'New', 101);
  assert.equal(t.length, MAX_TABS);
  assert.ok(!t.some(x => x.path === '/p/1'));
  assert.ok(t.some(x => x.path === '/p/0') && t.at(-1).path === '/p/new');
});

test('closing the open tab goes to the one on its right, else its left; another tab just goes', () => {
  const t = ['/a', '/b', '/c'].map((path, i) => ({ path, title: path, at: i }));
  assert.deepEqual(close(t, '/b', '/b?x=1'), { tabs: [t[0], t[2]], go: '/c' });
  assert.deepEqual(close(t, '/c', '/c').go, '/b');
  assert.deepEqual(close(t, '/a', '/c'), { tabs: [t[1], t[2]], go: null });
  assert.deepEqual(close([t[0]], '/a', '/a').go, '/');
});

test('the Supply menu copy of a page is the same tab (finance, 9 Dec 2026: Payment vouchers showed twice)', () => {
  let t = visit([], '/finance/to-do', 'To do', 1);
  t = visit(t, '/finance/payment-vouchers', 'Payment vouchers', 2);
  t = visit(t, '/supply/my-claims', 'My claims', 3);
  t = visit(t, '/supply/finance/payment-vouchers?status=DRAFT', 'Payment vouchers', 4);
  t = visit(t, '/my-claims', 'My claims', 5);
  t = visit(t, '/supply/finance/to-do', 'To do', 6);
  assert.deepEqual(t.map(x => x.path), ['/supply/finance/to-do', '/supply/finance/payment-vouchers?status=DRAFT', '/my-claims']);
  assert.equal(tabKey('/supply/finance/ap-invoices/'), '/finance/ap-invoices');
  assert.equal(tabKey('/supply'), '/supply');
  assert.equal(tabKey('/supplyx/y'), '/supplyx/y');
  // Closing either copy closes the one tab.
  assert.deepEqual(close(t, '/finance/payment-vouchers', '/my-claims').tabs.map(x => x.path), ['/supply/finance/to-do', '/my-claims']);
});

test('a row saved with both copies keeps one tab per page, the one used last, where the first stood', () => {
  const saved = [
    { path: '/finance/ap-invoices', title: 'AP invoices', at: 1 },
    { path: '/finance/payment-vouchers', title: 'Payment vouchers', at: 2 },
    { path: '/supply/finance/ap-invoices?x=1', title: 'AP invoices', at: 5 },
    { path: '/supply/finance/payment-vouchers', title: 'Payment vouchers', at: 1 },
  ];
  assert.deepEqual(dedupe(saved).map(x => x.path), ['/supply/finance/ap-invoices?x=1', '/finance/payment-vouchers']);
});

test('Finance pages, and only they, keep no tabs (finance, 11 Dec 2026)', () => {
  assert.equal(isFinancePage('/finance/ap-invoices?tab=x'), true);
  assert.equal(isFinancePage('/supply/finance/payment-vouchers'), true);
  assert.equal(isFinancePage('/finance'), true);
  assert.equal(isFinancePage('/supply/products'), false);
  assert.equal(isFinancePage('/financed-units'), false);
});

test('the row belongs to the person who opened it: someone else signing in starts with an empty row (walk, 25 Dec 2026)', () => {
  const kept = new Map();
  globalThis.sessionStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  try {
    claimTabs('u1|management|a');
    writeTabs([{ path: '/owners', title: 'Owners', at: 1 }, { path: '/sales/orders', title: 'Sales orders', at: 2 }]);
    claimTabs('u1|management|a');
    assert.equal(readTabs().length, 2, "the same person keeps the row");
    claimTabs('u2|sales|b');
    assert.deepEqual(readTabs(), [], "another person starts empty");
    writeTabs([{ path: '/sales/quotations', title: 'Quotations', at: 3 }]);
    claimTabs('u2|sales|c');
    assert.deepEqual(readTabs(), [], "the same person with other rights starts empty too");
  } finally {
    delete globalThis.sessionStorage;
  }
});

// Experience walk W8-42: a menu tab that kept `?engine=<a record not found>` reopened it on every click.
test('a tab that opens a record the frame could not find goes back to its list; other tabs stay', () => {
  const dead = '/scm/projects/999';
  const t = [
    { path: `/projects/list?engine=${encodeURIComponent(dead)}`, title: 'Projects', at: 1 },
    { path: '/projects/list?engine=%2Fscm%2Fprojects%2F5', title: 'Projects', at: 2 },
    { path: '/sales/orders/999999', title: 'Sales orders', at: 3 },
    { path: '/finance/payment-requests?tab=utilities', title: 'Payment requests', at: 4 },
  ];
  const out = forgetEngineRecord(t, '/projects/list', dead);
  assert.deepEqual(out.map(x => x.path), ['/projects/list', '/projects/list?engine=%2Fscm%2Fprojects%2F5', '/sales/orders/999999', '/finance/payment-requests?tab=utilities']);
});

test('a record that opens by id and then shows its number is one tab, beside its list', () => {
  const list = '/procurement/purchase-orders';
  const id = `${list}/3f2a1b4c-0d5e-4f60-8a71-92b3c4d5e6f7`;
  const no = `${list}/TC-PO-2612-272`;
  let t = visit([], list, 'Purchase orders', 1);
  t = visit(renameRecord(t, list, id), id, 'Purchase orders', 2);
  t = visit(renameRecord(t, id, no), no, 'TC-PO-2612-272', 3);
  assert.deepEqual(t.map(x => [x.path, x.title]), [[list, 'Purchase orders'], [no, 'TC-PO-2612-272']]);
  t = visit(renameRecord(t, no, id), id, 'Purchase orders', 4);
  t = visit(renameRecord(t, id, no), no, 'TC-PO-2612-272', 5);
  assert.equal(t.length, 2);
  const other = `${list}/TC-PO-2612-253`;
  assert.equal(visit(renameRecord(t, no, other), other, 'TC-PO-2612-253', 6).length, 3);
  assert.equal(renameRecord(t, id, '/procurement/goods-receipts/TC-GRN-2612-001'), t);
});

test('only a document number names a tab', () => {
  assert.equal(documentNo('/sales/orders/TC-SO-2610-019?tab=a'), 'TC-SO-2610-019');
  for (const p of ['/procurement/purchase-orders', '/procurement/purchase-orders/new', '/x/3f2a1b4c-0d5e-4f60-8a71-92b3c4d5e6f7', '/x/123']) assert.equal(documentNo(p), null);
});
