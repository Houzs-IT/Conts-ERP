// node --test src/lib/accountLinks.test.mjs. Where a link into an account (invitation, password reset) opens
// (functions/_lib/door.ts accountOrigin): the account's role decides, not the address the sender is on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { accountOrigin } = await import('../../functions/_lib/door.ts');

const from = (url, role) => accountOrigin(new Request(`${url}/api/x`), role);

test('an owner link is always the owner address, whichever live address it is sent from', () => {
  for (const at of ['https://erp.theconts.com', 'https://owner.theconts.com', 'https://erp.dreamcrafter.my', 'https://portal.theconts.com']) {
    assert.equal(from(at, 'owner'), 'https://owner.theconts.com', at);
  }
});

test('a staff link stays on the staff address it was sent from, and never opens the owner address', () => {
  assert.equal(from('https://erp.theconts.com', 'manager'), 'https://erp.theconts.com');
  assert.equal(from('https://erp.dreamcrafter.my', 'manager'), 'https://erp.dreamcrafter.my');
  assert.equal(from('https://owner.theconts.com', 'manager'), 'https://erp.theconts.com');
});

test('away from the live addresses (staging, a developer machine) the link stays where it was made', () => {
  for (const at of ['https://staging-preview.theconts-os.pages.dev', 'http://localhost:5173']) {
    assert.equal(from(at, 'owner'), at);
    assert.equal(from(at, 'manager'), at);
  }
});
