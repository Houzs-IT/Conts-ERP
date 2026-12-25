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

test('sending an invitation again unlocks the account, and an owner gets the owner portal invitation', async () => {
  const A = await import('../../functions/_lib/auth.ts');
  const { onRequestPost } = await import('../../functions/api/users/[id]/resend-invite.ts');
  const ran = [];
  const invited = { id: 'ZZ-owner', email: 'zztest.owner@example.test', full_name: 'ZZTEST Owner', role: 'owner', must_change_password: 1, last_login_at: null, is_active: 1 };
  const unsafe = async (sql, params) => {
    ran.push({ sql: String(sql).replace(/\s+/g, ' '), params });
    if (/SELECT id, email, full_name, role/.test(sql)) return [invited];
    return /information_schema|to_regclass|pg_attribute/.test(sql) ? [{ x: 1, n: 1, ok: 1, there: 1 }] : [];
  };
  const env = { TX: { unsafe }, SESSION_SECRET: 'zztest-secret' };
  const token = await A.signSession('zztest-secret', { userId: 'ZZ-boss', email: 'zztest.boss@example.test', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const request = new Request('https://erp.theconts.com/api/users/ZZ-owner/resend-invite', { method: 'POST', headers: { cookie: `tc_session=${token}` } });
  const res = await onRequestPost({ request, env, params: { id: 'ZZ-owner' } });
  assert.equal(res.status, 200);
  assert.ok(ran.some(r => /UPDATE users SET password_hash = .*failed_attempts = 0, locked_until = NULL/.test(r.sql)));
  const sent = JSON.stringify(ran.map(r => r.params));
  assert.match(sent, /Your Conts owner portal/);
  assert.match(sent, /https:\/\/owner\.theconts\.com/);
});
