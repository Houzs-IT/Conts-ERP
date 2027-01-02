// node --test src/lib/navigation.test.mjs. Which side (The Conts or Dream Crafter) a screen keeps the sidebar on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { firstOpenPath, navFor, screenClosed: closedTo, workspaceOf } = await import('./navigation.ts');

const systemPaths = side => navFor('management', true)
  .filter(group => group.workspace === side && group.label === 'SYSTEM')
  .flatMap(group => group.items.flatMap(item => [item.path, ...(item.children ?? []).map(child => child.path)]))
  .filter(Boolean);

test('My account, Users and roles, History and Messages not sent keep whichever side the person is on', () => {
  for (const path of ['/account', '/system/users', '/system/audit', '/system/messages-not-sent']) {
    assert.equal(workspaceOf(path), null, path);
  }
});

test('Dream Crafter System holds Users and roles, History and a Settings with only My account', () => {
  const dreamCrafterSystem = systemPaths('supply');
  for (const path of ['/system/users', '/system/audit', '/system/messages-not-sent', '/account']) assert.ok(dreamCrafterSystem.includes(path), path);
  for (const path of ['/system/integrations', '/system/ai-connector', '/notifications', '/system/settings/company']) {
    assert.ok(!dreamCrafterSystem.includes(path), path);
  }
  const dreamCrafterSettings = navFor('management', true).find(group => group.workspace === 'supply' && group.label === 'SYSTEM')
    ?.items.find(item => item.key === 'settings');
  assert.deepEqual(dreamCrafterSettings?.children?.map(tab => tab.key), ['myAccount']);
  assert.equal(dreamCrafterSettings?.label, 'My account');
});

test('System health is on no menu: it is in IT Support; its old address opens for everyone and says so', () => {
  for (const side of ['rental', 'supply']) assert.ok(!systemPaths(side).includes('/system/health'), side);
  assert.equal(closedTo('/system/health', { health: 'none', finance: 'none' }), false);
});

test('Messages not sent opens for Finance, whom the bell tells, and for whoever has History', () => {
  const at = (finance, health) => {
    const access = { finance, health };
    const onMenu = navFor('operations_staff', true, access).some(group => group.items.some(item => item.key === 'messagesNotSent'));
    return [onMenu, !closedTo('/system/messages-not-sent', access), !closedTo('/system/audit', access)];
  };
  assert.deepEqual(at('view', 'none'), [true, true, false]);
  assert.deepEqual(at('none', 'view'), [true, true, true]);
  assert.deepEqual(at('none', 'none'), [false, false, false]);
});

test('one-side screens still switch the sidebar to their side', () => {
  assert.equal(workspaceOf('/supply/it-support'), 'supply');
  assert.equal(workspaceOf('/system/category-access'), 'supply');
  assert.equal(workspaceOf('/system/it-support'), 'rental');
  assert.equal(workspaceOf('/system/integrations'), 'rental');
  assert.equal(workspaceOf('/system/ai-connector'), 'rental');
  assert.equal(workspaceOf('/notifications'), 'rental');
  assert.equal(workspaceOf('/system/settings/company'), 'rental');
  assert.equal(workspaceOf('/properties/units'), 'rental');
  assert.equal(workspaceOf('/sales/orders'), 'supply');
});

const { areaOfPath, screenClosed, findNav, subTabsFor } = await import('./navigation.ts');
const { ENGINE_PATH, engineScreenAt, menuPathFor, openablePath, PNL_MOVED } = await import('./scmEngine.ts');

test('The frame may open My claims on the ticked purchase orders, fifty at most', () => {
  // chew, 16 Dec 2026: tick several POs on the purchase order list and claim them together.
  const po = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const claim = (...ids) => `/supply/my-claims?po=${ids.join(',')}`;
  assert.equal(openablePath(claim(po(1))), claim(po(1)));
  assert.equal(openablePath(claim(po(1), po(2))), claim(po(1), po(2)));
  const production = `/supply/my-claims?pro=${po(1)},${po(2)}`;
  assert.equal(openablePath(production), production);
  assert.equal(openablePath(`${claim(po(1))}&pro=${po(2)}`), null);
  for (const bad of ['/supply/my-claims', '/my-claims', claim(), claim('1'), `${claim(po(1))}&tab=mine`, `${claim(po(1))},`, claim(...Array.from({ length: 51 }, (_, i) => po(i)))]) {
    assert.equal(openablePath(bad), null, bad);
  }
});

test('The frame may open a maintenance job and no other page', () => {
  // chew, 4 Dec 2026: the job opens from Maintenance spend's Job column (engine conts/embed.ts openInPropertyOs).
  const id = 'efdbee82-8604-497d-86d3-bd35f3c9c120';
  assert.equal(openablePath(`/operations/maintenance?id=${id}`), `/operations/maintenance?id=${id}`);
  for (const bad of [
    undefined, 42, '', '/operations/maintenance', '/operations/maintenance?id=', `/operations/maintenance?id=${id}&tab=done`,
    `/operations/maintenance?id=${id}/../../system/users`, '/operations/maintenance?id=a%2F..', '/system/users', 'https://evil.example/x',
    `//evil.example/operations/maintenance?id=${id}`, `/operations/maintenance?id=${'a'.repeat(81)}`,
  ]) assert.equal(openablePath(bad), null, String(bad));
});

test('Maintenance spend opens from Maintenance: Ledger decides who opens it, the menu stays on Maintenance', () => {
  // chew, 4 Dec 2026: the list belongs on Maintenance. It is the engine's ledger screen, as under Finance > Rental bills.
  const path = '/operations/maintenance/spend';
  assert.equal(ENGINE_PATH[path], '/scm/maintenance-spend');
  assert.equal(areaOfPath(path), 'ledger');
  assert.equal(screenClosed(path, { maintenance: 'full', finance: 'full', ledger: 'none' }), true);
  assert.equal(screenClosed(path, { maintenance: 'view', finance: 'view', ledger: 'view' }), false);
  assert.equal(workspaceOf(path), 'rental');
  assert.deepEqual(findNav(path), { group: 'Operations', item: 'Maintenance', label: 'Maintenance', page: 'Spend' });
  // Opened from Maintenance it stays there; opened from Finance it is Finance's own screen.
  assert.equal(menuPathFor('/scm/maintenance-spend', path), path);
  assert.equal(menuPathFor('/scm/maintenance-spend', '/finance/department-spend'), '/finance/maintenance-spend');
});

test('Deductions is a Unit report tab beside Airbnb reconciliation, no longer an Owners tab', () => {
  // chew, 10 Dec 2026: move Deductions next to Airbnb reconciliation. Its address and permission area stay the same.
  const path = '/properties/deductions';
  const groups = navFor('management', true);
  const found = subTabsFor(groups, path);
  assert.equal(found?.item.key, 'unitReport');
  assert.deepEqual(found?.tabs.map(tab => tab.key), ['unitReportMonthly', 'unitReportAirbnb', 'deductions', 'yearlyReport', 'ygrrReport']);
  assert.equal(found?.current, 'deductions');
  // On a phone the money tabs marked phone: false drop out; Deductions stays, as it did under Owners.
  assert.deepEqual(subTabsFor(groups, path, true)?.tabs.map(tab => tab.key), ['unitReportMonthly', 'deductions']);
  assert.deepEqual(findNav(path), { group: 'Units', item: 'Unit report', label: 'Deductions' });
  assert.equal(areaOfPath(path), 'deductions');
  assert.equal(workspaceOf(path), 'rental');
  const owners = groups.flatMap(group => group.items).find(item => item.key === 'ownerList');
  assert.deepEqual(owners?.children?.map(tab => tab.key), ['owners', 'ownerStatements', 'ownerPayouts', 'contracts', 'ownerBanks', 'ownerPortal']);
});

test('Profit and loss is one entry on each side, and every address a department had opens it there', () => {
  // Owner, 29 Dec 2026: the department is picked on top of the page, as on Receipts and payments, not in the menu.
  const views = new Map();
  for (const side of ['/finance', '/supply/finance']) {
    const menu = `${side}/profit-and-loss`;
    assert.equal(ENGINE_PATH[menu], '/scm/pnl');
    assert.equal(menuPathFor('/scm/pnl?view=renovation', menu), menu);
    for (const [from, to] of PNL_MOVED.filter(([f]) => f.startsWith(`${side}/`))) {
      const { pathname, search } = new URL(to, 'https://erp.example');
      const screen = engineScreenAt(pathname, search);
      assert.equal(screen?.menu, menu, from);
      assert.equal(ENGINE_PATH[from], undefined, from);
      views.set(from, screen.enginePath);
    }
  }
  const wanted = [['profit-and-loss-rental', 'rental'], ['profit-and-loss-cleaning', 'cleaning'], ['profit-and-loss-maintenance', 'maintenance'],
    ['profit-and-loss-renovation', 'renovation'], ['profit-and-loss-company', 'company'], ['cleaning-pnl', 'cleaning']];
  assert.deepEqual([...views], ['/finance', '/supply/finance'].flatMap(side => wanted.map(([slug, view]) => [`${side}/${slug}`, `/scm/pnl?view=${view}`])));
});

test('Reports holds reports only; the other pages it held have a menu entry elsewhere, once on each side', () => {
  // Owner, 21 Dec 2026: Reports held too much, move what is not a report to another part of the menu.
  const everything = navFor('management', true);
  for (const [side, prefix, s, commissionIn] of [['rental', '/finance', '', 'HR'], ['supply', '/supply/finance', 'Supply', 'HOME']]) {
    const groups = everything.filter(g => g.workspace === side);
    const part = key => groups.flatMap(g => g.items).find(i => i.key === `finance_${key}${s}`)?.children ?? [];
    assert.deepEqual(part('reports').map(c => c.label),
      ['Profit and loss', 'Receipts and payments', 'Balance sheet', 'Trial balance', 'Unit P&L', 'Rental unit costs', 'Spending by department', 'Renovation projects'], side);
    assert.deepEqual(part('books').map(c => c.label), ['Journal entries', 'General ledger'], side);
    assert.ok(part('rental_bills').some(c => c.path === `${prefix}/maintenance-spend`), side);
    const groupOf = path => groups.filter(g => g.items.some(i => i.path === path)).map(g => g.label);
    assert.deepEqual(groupOf(`${prefix}/commission`), [commissionIn], side);
    assert.deepEqual(groupOf(`${prefix}/ai-usage`), ['SYSTEM'], side);
    // Each address is in the menu once, and opening it keeps the sidebar on its side.
    const paths = groups.flatMap(g => g.items.flatMap(i => [i.path, ...(i.children ?? []).map(c => c.path)])).filter(Boolean);
    for (const slug of ['journal-entries', 'general-ledger', 'maintenance-spend', 'commission', 'ai-usage']) {
      const path = `${prefix}/${slug}`;
      assert.equal(paths.filter(p => p === path).length, 1, path);
      assert.equal(workspaceOf(path), side, path);
    }
  }
});

test('The pages moved out of Reports open for the same people as before, and stay off the phone', () => {
  for (const prefix of ['/finance', '/supply/finance']) {
    for (const slug of ['journal-entries', 'general-ledger', 'maintenance-spend', 'commission', 'ai-usage']) {
      assert.equal(areaOfPath(`${prefix}/${slug}`), 'ledger', slug);
      assert.equal(screenClosed(`${prefix}/${slug}`, { ledger: 'none' }), true, slug);
    }
    // Everyone's pay: Full on the Ledger only. AI usage opens with any level on it.
    assert.equal(screenClosed(`${prefix}/commission`, { ledger: 'edit' }), true);
    assert.equal(screenClosed(`${prefix}/commission`, { ledger: 'full' }), false);
    assert.equal(screenClosed(`${prefix}/ai-usage`, { ledger: 'view' }), false);
  }
  const shown = access => navFor('operations_staff', true, access).flatMap(g => g.items).map(i => i.path);
  assert.ok(!shown({ hr: 'full', ledger: 'edit' }).includes('/finance/commission'), 'HR staff do not see everyone\'s pay');
  assert.ok(!shown({ hr: 'full', ledger: 'none' }).includes('/finance/ai-usage'));
  assert.ok(shown({ hr: 'none', ledger: 'full' }).includes('/finance/commission'));
  // Finance is not on the phone (owner, 11 Oct 2026), nor are the two that left it.
  const moved = navFor('management', true).flatMap(g => g.items).filter(i => /\/(commission|ai-usage)$/.test(i.path ?? ''));
  assert.equal(moved.length, 4);
  for (const item of moved) assert.equal(item.phone, false, item.path);
});

test('with the dashboard closed, "/" opens a screen the person can open', () => {
  const access = { dashboard: 'none' };
  const who = { role: 'management', access };
  assert.equal(closedTo('/', access), true);
  const path = firstOpenPath(who, true);
  assert.notEqual(path, '/');
  assert.equal(closedTo(path, access), false);
});

test('Bank and voucher numbering is under Finance > Setup on both sides and opens the page its refusals name', () => {
  // Owner, 26 Dec 2026 (walk W5-17, W6-7): "has no series letter yet" sent finance to a page no menu had.
  const everything = navFor('management', true);
  for (const [side, prefix, s] of [['rental', '/finance', ''], ['supply', '/supply/finance', 'Supply']]) {
    const setup = everything.filter(g => g.workspace === side).flatMap(g => g.items).find(i => i.key === `finance_setup${s}`);
    const entry = setup?.children?.find(c => c.label === 'Bank and voucher numbering');
    assert.equal(entry?.path, `${prefix}/bank-and-voucher-numbering`, side);
    assert.equal(ENGINE_PATH[entry.path], '/scm/settlement-setup', side);
    assert.equal(areaOfPath(entry.path), 'ledger', side);
    assert.equal(workspaceOf(entry.path), side, side);
  }
  // "Set it now" inside the engine's frame: the menu follows to the entry on the side the person is on.
  assert.equal(menuPathFor('/scm/settlement-setup', '/finance/payment-vouchers'), '/finance/bank-and-voucher-numbering');
  assert.equal(menuPathFor('/scm/settlement-setup', '/supply/finance/official-receipts'), '/supply/finance/bank-and-voucher-numbering');
});
