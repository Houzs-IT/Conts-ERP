import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { POSTURE_SQL, nothingChecked, open, seal } from '../../scripts/check-rls-posture.mjs';

const pair = () => {
  const k = generateKeyPairSync('x25519');
  return { pub: k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
};

test('the report opens with its own key, out of a whole log, and with no other key', () => {
  const mine = pair(), other = pair();
  const sealed = seal('{"tables":1}', mine.pub);
  assert.ok(!sealed.includes('tables'));
  assert.equal(open(`check\tCheck\t2026-12-25T00:00:00Z ${sealed}\nnext line`, mine.priv), '{"tables":1}');
  assert.throws(() => open(sealed, other.priv));
  // Two runs' logs together: the reader gets their own, wherever it stands.
  assert.equal(open(`${seal('theirs', other.pub)}\n${sealed}`, mine.priv), '{"tables":1}');
  assert.throws(() => seal('x', 'not a key'));
});

test('the check is one read-only statement', () => {
  assert.ok(!POSTURE_SQL.includes(';'));
  assert.match(POSTURE_SQL.trim(), /^with /);
  const code = POSTURE_SQL.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''");
  assert.doesNotMatch(code, /\b(insert|update|delete|alter|create|drop|grant|revoke|truncate|set|call|do)\b/i);
});

const check = async (pg) => (await pg.query(POSTURE_SQL)).rows[0].report;

test('a table open to everyone never reads as clean, with or without the public API roles', async () => {
  const pg = new PGlite();
  try {
    await pg.exec('create schema shop; grant usage on schema shop to public; create table shop.open_table (a int); grant select, insert on shop.open_table to public;');
    const without = await check(pg);
    assert.equal(without.tables.rls_off_reachable_select, 0); // the trap: a zero that means nothing
    assert.match(nothingChecked(without), /no role named anon or authenticated/);

    await pg.exec('create role anon nologin');
    assert.match(nothingChecked(await check(pg)), /no role named authenticated/);

    await pg.exec('create role authenticated nologin');
    const found = await check(pg);
    assert.equal(nothingChecked(found), null);
    assert.equal(found.tables.rls_off_reachable_select_anon, 1);
    assert.equal(found.tables.rls_off_reachable_write_anon, 1);
    assert.deepEqual(found.tables.rls_off_reachable_names, ['shop.open_table']);
    for (const k of ['database', 'as_role', 'at', 'server']) assert.ok(found.checked[k], k);
  } finally { await pg.close(); }
});

test('a database with none of our tables is refused, not reported clean', async () => {
  const pg = new PGlite();
  try {
    await pg.exec('create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (a int)');
    assert.match(nothingChecked(await check(pg)), /no tables or views/);
  } finally { await pg.close(); }
});

test('a login role is shown with what decides whether it can go: expiry, use, and what depends on it', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon nologin; create role authenticated nologin; create schema shop; create table shop.t (a int);
      create role old_tool login valid until '2020-01-01'; create role lasting login; create role helper nologin; grant lasting to helper;
      grant usage on schema shop to lasting; create schema owned authorization lasting;
      create schema auth; grant usage on schema auth to anon; create table auth.open_one (a int); grant select on auth.open_one to anon;`);
    const found = await check(pg);
    const role = (name) => found.login_roles.find((r) => r.role === name);
    assert.equal(role('old_tool').password_expired, true);
    assert.deepEqual([role('old_tool').open_connections, role('old_tool').objects_owned, role('old_tool').other_dependencies, role('old_tool').members], [0, 0, 0, null]);
    assert.equal(role('lasting').password_expires, null);
    assert.equal(role('lasting').password_expired, false);
    assert.deepEqual([role('lasting').objects_owned, role('lasting').other_dependencies, role('lasting').members], [1, 1, ['helper']]);
    assert.deepEqual(found.supabase_own_tables.rls_off_reachable_names, ['auth.open_one']);
  } finally { await pg.close(); }
});
