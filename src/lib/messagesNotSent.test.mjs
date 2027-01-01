// node --test src/lib/messagesNotSent.test.mjs (NODE_OPTIONS=--experimental-strip-types). Messages not sent: who may read
// it and what it shows, and where the health alarms now send people. Real SQL (PGlite), invented data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { partOfAddress } = await import('../../functions/api/system/messages-not-sent.ts');
const { ROUTE_AREAS } = await import('../../functions/_lib/access.ts');
const H = await import('../../functions/_lib/healthAlerts.ts');
const { PGlite } = await import('@electric-sql/pglite');

test('an address is shown in part only', () => {
  assert.equal(partOfAddress('owner@example.com'), 'o***@example.com');
  assert.equal(partOfAddress('+60 12-345 6789'), '***6789');
  assert.equal(partOfAddress('unknown'), '***');
});

test('the address is open to History and to Finance', () => {
  const route = ROUTE_AREAS.find(r => r.path.test('/api/system/messages-not-sent'));
  assert.deepEqual([route.method, route.area], ['GET', ['health', 'finance']]);
});

test('an alarm carries the whole problem and never sends anyone to the page that moved', async () => {
  const db = new PGlite();
  await db.exec(`
    create table departments (id text primary key, side text, kind text);
    create table users (id text primary key, email text, role text, is_active int default 1, department_id text, position_id text, side text);
    create table access_rules (scope text, scope_id text, area text, level text);
    create table user_notifications (id text primary key, user_id text, kind text, title text, body text, link text, entity_table text, entity_id text, dedupe_key text, created_at text, unique (user_id, dedupe_key));
    create table settings (key text primary key, value text, updated_at text);
    insert into users (id, role) values ('boss', 'management');`);
  const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
  const card = (key, status) => [{ key, label: `ZZTEST ${key}`, status, value: '', summary: 'ZZTEST summary', detail: 'ZZTEST what it means and what to do.' }];
  const expected = { channex: '/system/integrations', whatsapp: '/system/integrations', email: '/system/messages-not-sent', screens: null };
  for (const [key, link] of Object.entries(expected)) {
    await db.exec('delete from settings; delete from user_notifications');
    for (const status of ['critical', 'critical', 'ok']) await H.alertOnChanges(env, card(key, status), 'https://erp.example');
    const [bad, good] = (await db.query('select * from user_notifications order by kind')).rows;
    assert.deepEqual([bad.link, good.link], [link, link], key);
    assert.equal(bad.title, `ZZTEST ${key} needs attention`);
    assert.match(bad.body, /ZZTEST summary[^]*what it means and what to do[^]*Malaysia time/);
    assert.doesNotMatch(bad.body + good.body, /\/system\/health/);
  }
});
