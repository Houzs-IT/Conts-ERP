// node --test src/lib/navigation.test.mjs. Which side (The Conts or Dream Crafter) a screen keeps the sidebar on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { groupsForSide, navFor, workspaceOf } = await import('./navigation.ts');

const systemPaths = side => navFor('management', true)
  .filter(group => group.workspace === side && group.label === 'SYSTEM')
  .flatMap(group => group.items.flatMap(item => [item.path, ...(item.children ?? []).map(child => child.path)]))
  .filter(Boolean);

test('My account, Users and roles and System health keep whichever side the person is on', () => {
  for (const path of ['/account', '/system/users', '/system/health']) {
    assert.equal(workspaceOf(path), null, path);
  }
});

test('Dream Crafter System holds Users and roles, System health and a Settings with only My account', () => {
  const dreamCrafterSystem = systemPaths('supply');
  for (const path of ['/system/users', '/system/health', '/account']) assert.ok(dreamCrafterSystem.includes(path), path);
  for (const path of ['/system/integrations', '/system/ai-connector', '/notifications', '/system/settings/company']) {
    assert.ok(!dreamCrafterSystem.includes(path), path);
  }
  const dreamCrafterSettings = navFor('management', true).find(group => group.workspace === 'supply' && group.label === 'SYSTEM')
    ?.items.find(item => item.key === 'settings');
  assert.deepEqual(dreamCrafterSettings?.children?.map(tab => tab.key), ['myAccount']);
  assert.equal(dreamCrafterSettings?.label, 'My account');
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
const { ENGINE_PATH, menuPathFor, openablePath } = await import('./scmEngine.ts');

test('The frame may open My claims on the ticked purchase orders, fifty at most', () => {
  // chew, 16 Dec 2026: tick several POs on the purchase order list and claim them together.
  const po = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const claim = (...ids) => `/supply/my-claims?po=${ids.join(',')}`;
  assert.equal(openablePath(claim(po(1))), claim(po(1)));
  assert.equal(openablePath(claim(po(1), po(2))), claim(po(1), po(2)));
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
  // chew, 4 Dec 2026: the list belongs on Maintenance. It is the engine's ledger screen, as under Finance > Reports.
  const path = '/operations/maintenance/spend';
  assert.equal(ENGINE_PATH[path], '/scm/maintenance-spend');
  assert.equal(areaOfPath(path), 'ledger');
  assert.equal(screenClosed(path, { maintenance: 'full', finance: 'full', ledger: 'none' }), true);
  assert.equal(screenClosed(path, { maintenance: 'view', finance: 'view', ledger: 'view' }), false);
  assert.equal(workspaceOf(path), 'rental');
  assert.deepEqual(findNav(path), { group: 'Operations', item: 'Maintenance', label: 'Maintenance', page: 'Spend' });
  // Opened from Maintenance it stays there; opened from Finance it is Finance's own screen.
  assert.equal(menuPathFor('/scm/maintenance-spend', path), path);
  assert.equal(menuPathFor('/scm/maintenance-spend', '/finance/cleaning-pnl'), '/finance/maintenance-spend');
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

test('Dream Crafter people lose the Rental groups when Supply Chain groups exist, everyone else keeps all', () => {
  const groups = navFor('management', true);
  const sidesOf = list => new Set(list.map(group => group.workspace));
  assert.deepEqual([...sidesOf(groups)].sort(), ['rental', 'supply']);
  assert.deepEqual([...sidesOf(groupsForSide(groups, 'dream_crafter'))], ['supply']);
  for (const side of ['conts', 'both', undefined]) assert.equal(groupsForSide(groups, side), groups, String(side));
  const rentalOnly = groups.filter(group => group.workspace === 'rental');
  assert.equal(groupsForSide(rentalOnly, 'dream_crafter'), rentalOnly);
});

test('Supply Chain holds its own Mail center, Mailboxes and AI Connector', () => {
  assert.equal(workspaceOf('/supply/mail'), 'supply');
  assert.equal(workspaceOf('/supply/mail/mailboxes'), 'supply');
  assert.equal(workspaceOf('/supply/ai-connector'), 'supply');
  assert.equal(workspaceOf('/mail'), 'rental');
  const supplySystem = navFor('management', true).find(group => group.workspace === 'supply' && group.label === 'SYSTEM');
  const keys = supplySystem?.items.map(item => item.key) ?? [];
  for (const key of ['mailCenterSupply', 'mailboxesSupply', 'aiConnectorSupply']) assert.ok(keys.includes(key), key);
});
