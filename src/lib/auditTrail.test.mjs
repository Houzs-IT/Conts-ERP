// node --test src/lib/auditTrail.test.mjs. The audit trail (owner, 13 Dec 2026): migration 0473's row trigger on real
// SQL (PGlite), the app's audit() and sign-in record (functions/_lib/db.ts, twoFactor.ts) against a stand-in
// transaction that keeps what was sent, the masking rule (auditMask.ts), and the AI Connector's audit_trail
// (mcpAuditTrail.ts) against a stand-in ERP that refuses what the person may not open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const M = await import('../../functions/_lib/auditMask.ts');
const D = await import('../../functions/_lib/db.ts');
const F = await import('../../functions/_lib/twoFactor.ts');
const T = await import('../../functions/_lib/mcpAuditTrail.ts');

/* ---------- migration 0473 on real SQL ---------- */

async function database() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`
    create schema pos; set search_path = pos;
    create table users (id text primary key, email text, password_hash text, role text, last_login_at text, failed_attempts int default 0);
    create table audit_log (id bigint generated always as identity primary key, actor_id text references users(id) on delete set null,
      actor_label text not null, action text not null, entity_table text not null, entity_id text not null, before_state text,
      after_state text, source text not null default 'web', occurred_at text not null);
    create table tasks (id text primary key, status text, assignee_id text, updated_at text);
    create table reservations (id text primary key, status text, amount int);
    create table booking_payments (id text primary key, reservation_id text, amount int, reference text);
    create table owner_statements (id text primary key, status text, finalised_by text);
    create table owner_bank_accounts (id text primary key, owner_id text, account_number text, account_last4 text);
    insert into users (id, email, role) values ('u1', 'aina@x', 'operations_staff'), ('u2', 'boss@x', 'management');
    insert into tasks values ('t1', 'pending', null, '2026-12-01');
    insert into reservations values ('r1', 'confirmed', 10000);
    insert into owner_statements values ('s1', 'draft', null);
  `);
  const sql = fs.readFileSync(new URL('../../migrations-pg/0473_audit_trail.sql', import.meta.url), 'utf8')
    .split('\n').filter(l => !/^\s*(set local|select demo\.sync)/i.test(l)).join('\n');
  await db.exec(sql);
  /** One statement as the API sends a write: in a transaction that first sets who is acting (db.ts STAMP). */
  const as = async (who, text) => db.transaction(async tx => {
    if (who) await tx.query(`select set_config('app.actor_id', $1, true), set_config('app.actor_label', $2, true), set_config('app.on_behalf_of', $3, true)`, [who.id, who.label, who.behalf ?? '']);
    await tx.exec(text);
  });
  const trail = async (entity, id) => (await db.query(`select * from audit_log where entity_table = $1 and entity_id = $2 order by id`, [entity, id])).rows
    .map(r => ({ ...r, before: r.before_state && JSON.parse(r.before_state), after: r.after_state && JSON.parse(r.after_state) }));
  return { db, as, trail };
}

test('an update records the person, the time, and only the changed fields before and after', async () => {
  const { db, as, trail } = await database();
  await as({ id: 'u1', label: 'Aina' }, `update tasks set status = 'done', assignee_id = 'u1', updated_at = '2026-12-13' where id = 't1'`);
  const [r] = await trail('tasks', 't1');
  assert.equal(r.actor_id, 'u1');
  assert.equal(r.actor_label, 'Aina');
  assert.equal(r.action, 'tasks.update');
  assert.equal(r.source, 'row');
  assert.match(r.occurred_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(r.before, { status: 'pending', assignee_id: null }, 'updated_at is left out');
  assert.deepEqual(r.after, { status: 'done', assignee_id: 'u1' });
  await as({ id: 'u1', label: 'Aina' }, `update tasks set updated_at = '2026-12-14' where id = 't1'`);
  assert.equal((await trail('tasks', 't1')).length, 1, 'a save that changed nothing adds nothing');
  await db.close();
});

test('a delete keeps the whole record as before; a write with nobody signed in is System', async () => {
  const { db, as, trail } = await database();
  await as({ id: 'u2', label: 'Boss' }, `delete from tasks where id = 't1'`);
  const [r] = await trail('tasks', 't1');
  assert.equal(r.action, 'tasks.delete');
  assert.deepEqual(r.before, { id: 't1', status: 'pending', assignee_id: null });
  assert.equal(r.after, null);
  await as(null, `update reservations set amount = 12000 where id = 'r1'`);
  const [s] = await trail('reservations', 'r1');
  assert.equal(s.actor_id, null);
  assert.equal(s.actor_label, 'System');
  assert.equal(s.source, 'system');
  await db.close();
});

test('a status change and an approval are recorded, a payment goes on its reservation, the real person is kept', async () => {
  const { db, as, trail } = await database();
  await as({ id: 'u1', label: 'Aina' }, `update reservations set status = 'cancelled' where id = 'r1'`);
  await as({ id: 'u1', label: 'Aina', behalf: 'Lim (u2)' }, `insert into booking_payments values ('p1', 'r1', 5000, 'DuitNow 123')`);
  await as({ id: 'u2', label: 'Boss' }, `update owner_statements set status = 'final', finalised_by = 'u2' where id = 's1'`);
  const res = await trail('reservations', 'r1');
  assert.deepEqual([res[0].before, res[0].after], [{ status: 'confirmed' }, { status: 'cancelled' }]);
  assert.equal(res[1].action, 'booking_payments.insert');
  assert.equal(res[1].after.amount, 5000);
  assert.equal(res[1].on_behalf_of, 'Lim (u2)');
  const [st] = await trail('owner_statements', 's1');
  assert.equal(st.actor_id, 'u2');
  assert.deepEqual(st.after, { status: 'final', finalised_by: 'u2' });
  await db.close();
});

test('secret fields are masked when the row is written; sign-in bookkeeping columns are quiet', async () => {
  const { db, as, trail } = await database();
  await as({ id: 'u2', label: 'Boss' }, `update users set password_hash = 'pbkdf2$abc' where id = 'u1'`);
  await as(null, `update users set last_login_at = '2026-12-13', failed_attempts = 0 where id = 'u1'`);
  await as({ id: 'u2', label: 'Boss' }, `insert into owner_bank_accounts values ('b1', 'o1', '1234567890', '7890')`);
  const users = await trail('users', 'u1');
  assert.equal(users.length, 1);
  assert.deepEqual(users[0].before, { password_hash: null }, 'null stays null');
  assert.deepEqual(users[0].after, { password_hash: '***' });
  const [bank] = await trail('owners', 'o1');
  assert.equal(bank.after.account_number, '***');
  assert.equal(bank.after.account_last4, '7890');
  const raw = (await db.query(`select string_agg(coalesce(before_state, '') || coalesce(after_state, ''), '') as s from audit_log`)).rows[0].s;
  assert.doesNotMatch(raw, /pbkdf2|1234567890/, 'the secret never reaches the table');
  await db.close();
});

test('the trail is append-only, a deleted person keeps their id, and a failing trail never stops the change', async () => {
  const { db, as, trail } = await database();
  await as({ id: 'u1', label: 'Aina' }, `update tasks set status = 'done' where id = 't1'`);
  await assert.rejects(() => db.exec(`update audit_log set actor_label = 'x'`), /append-only/);
  await assert.rejects(() => db.exec(`delete from audit_log`), /append-only/);
  await assert.rejects(() => db.exec(`truncate audit_log`), /append-only/);
  await db.exec(`delete from users where id = 'u1'`);
  assert.equal((await trail('tasks', 't1'))[0].actor_id, 'u1');
  await db.exec(`alter table audit_log rename to audit_log_away`);
  await as({ id: 'u2', label: 'Boss' }, `update tasks set status = 'pending' where id = 't1'`);
  assert.equal((await db.query(`select status from tasks where id = 't1'`)).rows[0].status, 'pending', 'the change went through');
  await db.close();
});

/* ---------- the app's audit() and the sign-in record ---------- */

/** An env whose transaction keeps every statement sent (audit() and logLogin write through env.TX). */
function stand(fail = false) {
  const sent = [];
  const TX = { unsafe: async (sql, args) => { if (fail && /audit_log/.test(sql)) throw new Error('boom'); sent.push({ sql, args }); return []; } };
  return { env: { TX }, sent };
}

test('audit() masks secret values before the row is written', async () => {
  const { env, sent } = stand();
  await D.audit(env, { actorId: 'u2', actorLabel: 'Boss', action: 'owner.bank', entityTable: 'owners', entityId: 'o1',
    before: { bankAccountNumber: '1234567890', pin: '4321' }, after: { bankAccountNumber: '9999888877', note: 'ok', nested: { apiKey: 'k-1' } } });
  const row = sent.find(s => /INSERT INTO audit_log/.test(s.sql));
  assert.ok(row);
  assert.deepEqual(JSON.parse(row.args[5]), { bankAccountNumber: '***', pin: '***' });
  assert.deepEqual(JSON.parse(row.args[6]), { bankAccountNumber: '***', note: 'ok', nested: { apiKey: '***' } });
  assert.doesNotMatch(JSON.stringify(row.args), /1234567890|9999888877|4321|k-1/);
});

test('a sign-in, a failed one, and an address with no account are recorded on the trail', async () => {
  const { env, sent } = stand();
  const request = new Request('https://erp.example/api/auth/login', { headers: { 'user-agent': 't' } });
  await F.logLogin(env, request, { userId: 'u1', email: 'Aina@X', result: 'success', method: 'password' });
  await F.logLogin(env, request, { userId: 'u1', email: 'aina@x', result: 'wrong_password', method: 'password' });
  await F.logLogin(env, request, { userId: null, email: 'nobody@x', result: 'wrong_password', method: 'password' });
  const rows = sent.filter(s => /INSERT INTO audit_log/.test(s.sql)).map(s => s.args);
  assert.deepEqual(rows.map(a => [a[0], a[2], a[3], a[4]]), [
    ['u1', 'auth.sign_in', 'users', 'u1'], ['u1', 'auth.sign_in_failed', 'users', 'u1'], [null, 'auth.sign_in_failed', 'users', 'email:nobody@x'],
  ]);
  assert.deepEqual(JSON.parse(rows[1][6]), { result: 'wrong_password', method: 'password' });
});

test('the masking rule: secrets go, look-alikes stay', () => {
  for (const k of ['password', 'password_hash', 'newPassword', 'totp_secret', 'access_hash', 'unsub_token', 'pin', 'loginPin', 'api_key', 'bank_account', 'bankAccountNumber', 'account_number', 'card_number', 'cvv', 'ic_number', 'passportNumber', 'secret']) {
    assert.equal(M.isSecretKey(k), true, k);
  }
  for (const k of ['status', 'bank_account_last4', 'bank_account_id', 'bank_name', 'account_last4', 'needs_pass_key', 'pass_key_fee', 'mapping', 'deposit_card', 'full_access_card', 'passed', 'checkin', 'unit_code']) {
    assert.equal(M.isSecretKey(k), false, k);
  }
  assert.deepEqual(M.maskSecrets({ a: [{ token: 'x' }], pin: null }), { a: [{ token: '***' }], pin: null });
});

/* ---------- the AI Connector's audit_trail ---------- */

const SEARCH = {
  hma123: [{ kind: 'reservation', id: 'r1', label: 'Ali Baba', ref: 'HMA123', sub: 'Skyline D25-13', checkIn: '2026-11-02' }],
  hmb999: [{ kind: 'reservation', id: 'r2', label: 'Other', ref: 'HMB999', sub: 'Skyline A1' }],
  'so-1': [{ kind: 'sales_order', id: 'SO-1', label: 'SO-1', sub: 'x' }],
};
const HISTORY = {
  r1: [
    { id: 2, actorId: 'u1', actorLabel: 'Aina', actorRole: 'operations_staff', actorKind: 'person', action: 'reservation.status', entityTable: 'reservations', entityId: 'r1',
      before: { status: 'confirmed' }, after: { status: 'cancelled' }, source: 'web', occurredAt: '2026-12-13T02:00:00.000Z', onBehalfOf: null },
    { id: 1, actorId: 'u1', actorLabel: 'Aina', actorRole: 'operations_staff', actorKind: 'person', action: 'booking_payments.insert', entityTable: 'reservations', entityId: 'r1',
      before: null, after: { amount: 5000, reference: 'DuitNow', token: 'leak' }, source: 'row', occurredAt: '2026-12-12T02:00:00.000Z', onBehalfOf: null },
  ],
};

/** `deny`: paths the person may not read (the ERP's own 403); r2 is a reservation their role cannot open. */
function erp(deny = []) {
  const reads = [];
  const deps = {
    origin: 'https://erp.example',
    async read(path, q) {
      reads.push({ path, q });
      if (deny.some(d => path.startsWith(d)) || path === '/api/reservations/r2') return { ok: false, status: 403, message: 'Not available to your role.', note: 'no access' };
      if (path === '/api/search') return { ok: true, status: 200, value: SEARCH[String(q.q).toLowerCase()] ?? [] };
      if (path === '/api/reservations/r1') return { ok: true, status: 200, value: { id: 'r1', externalRef: 'HMA123', documents: [] } };
      if (path === '/api/audit') return { ok: true, status: 200, value: { total: (HISTORY[q.entityId] ?? []).length, data: HISTORY[q.entityId] ?? [], names: { u1: 'Aina' } } };
      return { ok: false, status: 404, message: 'not found', note: 'not found' };
    },
    async fetchFile() { return { status: 404, contentType: '', body: new Uint8Array() }; },
    async statementPdf() { return { ok: false, status: 404, message: 'no', note: 'no' }; },
  };
  return { deps, reads };
}

test('audit_trail: a record the person can open gives who, when, the action and each field before and after', async () => {
  const { deps, reads } = erp();
  const r = await T.runAuditTrail(deps, { number: 'hma123', from: '2026-12-01' });
  assert.equal(r.status, 200);
  const body = JSON.parse(r.text);
  assert.equal(body.record.number, 'HMA123');
  assert.equal(body.total, 2);
  assert.deepEqual(body.entries[0], { at: '2026-12-13 10:00:00 MYT (UTC+8)', who: 'Aina', whoId: 'u1', role: 'operations_staff', kind: 'person', onBehalfOf: null,
    action: 'reservation.status', source: 'web', changes: [{ field: 'status', before: 'confirmed', after: 'cancelled' }] });
  assert.deepEqual(body.entries[1].changes.find(c => c.field === 'token'), { field: 'token', before: null, after: '***' });
  const asked = reads.find(x => x.path === '/api/audit').q;
  assert.deepEqual(asked, { entityTable: 'reservations', entityId: 'r1', rows: '1', page: 1, pageSize: 100, from: '2026-12-01' });
});

test('audit_trail: a record the person may not open is refused, and its history is never read', async () => {
  const { deps, reads } = erp();
  const r = await T.runAuditTrail(deps, { number: 'HMB999' });
  assert.equal(r.isError, true);
  assert.equal(r.status, 403);
  assert.equal(reads.some(x => x.path === '/api/audit'), false);
  const area = await T.runAuditTrail(erp(['/api/audit']).deps, { id: 'reservation:r1' });
  assert.equal(area.status, 403, "the History panel's own area check refuses too");
  assert.equal((await T.runAuditTrail(erp().deps, { number: 'nothing-like-it' })).status, 404);
  assert.equal((await T.runAuditTrail(erp().deps, { number: 'SO-1' })).status, 404, 'supply chain history is not in this trail');
  assert.equal((await T.runAuditTrail(erp().deps, { number: 'hma123', from: '13/12/2026' })).status, 400);
});

test('imports run as an import: by System with nobody signed in, by the person who ran one (live test, 14 Dec 2026)', async () => {
  assert.deepEqual(await D.runAsImport(async () => D.currentActor()), { id: '', label: 'System', onBehalfOf: null, via: 'import' });
  const by = await D.runAsActor({ id: 'u9', label: 'ZZTEST Person' }, () => D.runAsImport(async () => D.currentActor()));
  assert.deepEqual(by, { id: 'u9', label: 'ZZTEST Person', onBehalfOf: null, via: 'import' });
  assert.equal(T.mytTime('2026-12-01T16:30:00.000Z'), '2026-12-02 00:30:00 MYT (UTC+8)');
});
