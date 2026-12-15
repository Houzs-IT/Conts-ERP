// node --test src/lib/dreamCrafterHost.test.mjs. Dream Crafter's own address opens the app on Dream Crafter's side (CONTS-0082).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { homeFor, isDreamCrafterHost, doorFor } = await import('../../functions/_lib/door.ts');
const { workspaceOf, isDreamCrafterHost: isDreamCrafterHostClient } = await import('./navigation.ts');

const at = host => new Request(`https://${host}/api/auth/login`);

test('only dreamcrafter.my and addresses under it count as Dream Crafter hosts', () => {
  for (const h of ['dreamcrafter.my', 'erp.dreamcrafter.my', 'ERP.DreamCrafter.my']) assert.ok(isDreamCrafterHost(h), h);
  for (const h of ['erp.theconts.com', 'dreamcrafter.my.evil.com', 'notdreamcrafter.my', 'localhost']) assert.ok(!isDreamCrafterHost(h), h);
  // The sidebar and sign-in page use the client copy; it must agree with the server's.
  for (const h of ['dreamcrafter.my', 'erp.dreamcrafter.my', 'erp.theconts.com', 'dreamcrafter.my.evil.com', 'notdreamcrafter.my']) {
    assert.equal(isDreamCrafterHostClient(h), isDreamCrafterHost(h), h);
  }
});

test('erp.dreamcrafter.my is the staff door, as erp.theconts.com is', () => {
  assert.equal(doorFor(at('erp.dreamcrafter.my')), 'ops');
});

test('on Dream Crafter\'s address office accounts that may see Dream Crafter land on its sales orders', () => {
  const dc = at('erp.dreamcrafter.my');
  assert.equal(homeFor({ role: 'management', side: 'both' }, dc), '/sales/orders');
  assert.equal(homeFor({ role: 'operations_staff', side: 'both', department: 'Finance' }, dc), '/sales/orders');
  assert.equal(homeFor({ role: 'operations_staff', side: 'dream_crafter' }, dc), '/sales/orders');
  assert.equal(workspaceOf('/sales/orders'), 'supply');
});

test('on Dream Crafter\'s address a The Conts-only account, field staff and owners keep their usual landing', () => {
  const dc = at('erp.dreamcrafter.my');
  assert.equal(homeFor({ role: 'operations_staff', side: 'conts' }, dc), '/operations/today');
  assert.equal(homeFor({ role: 'housekeeper', kind: 'cleaning', side: 'both' }, dc), '/portal/today');
  assert.equal(homeFor({ role: 'owner', side: 'both' }, dc), '/owner');
});

test('erp.theconts.com and calls without a request land as before', () => {
  const conts = at('erp.theconts.com');
  assert.equal(homeFor({ role: 'management', side: 'both' }, conts), '/');
  assert.equal(homeFor({ role: 'operations_staff', side: 'both', department: 'Finance' }, conts), '/owners?view=statements');
  assert.equal(homeFor({ role: 'operations_staff', side: 'both' }, conts), '/operations/today');
  assert.equal(homeFor({ role: 'management', side: 'both' }), '/');
});
