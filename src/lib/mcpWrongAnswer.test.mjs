// node --test src/lib/mcpWrongAnswer.test.mjs. report_wrong_answer and the call log's phase 2 fields (owner, 16 Dec
// 2026; functions/_lib/mcpWrongAnswer.ts, mcpStore.ts, migration 0536): the hub call against a FAKE hub (fields,
// headers, idempotency key), 20 a person a day, "IT must set the hub key", hub failures, redaction of the logged
// question, and that no key, email or reported number reaches the call log. No network; the SQL runs on PGlite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const W = await import('../../functions/_lib/mcpWrongAnswer.ts');
const H = await import('../../functions/_lib/mcpHowto.ts');

const HUB_KEY = 'hub_CONTS_' + 'zzTESTkeyzzTESTkeyzzTESTkey';
const NOW = new Date('2026-12-16T03:00:00Z');
const reporter = { id: 'zztest-user-1', reporterId: 'zztest-user-1', name: 'ZZTEST Staff', email: 'zztest.staff@example.test', company: 'The Conts', department: 'Operations' };
const ARGS = { question: 'Occupancy this month? mail boss@example.test', mcp_value: '71%', staff_value: '68%', metric_id: 'occupancy', note: 'Dashboard, this month' };
const sha = (s) => createHash('sha256').update(s).digest('hex');

function fakeHub(answer = () => ({ status: 201, body: { code: 'CONTS-0042', status: 'open' } })) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) });
    const a = answer(calls.length);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetch };
}
function fakeStore(recent = 0) {
  const rows = [];
  return {
    rows,
    countRecent: async (id) => recent + rows.filter(r => r.staffId === id).length,
    findFiled: async (key) => { const r = rows.find(x => x.idempotencyKey === key && x.hubTicketCode); return r ? { hubTicketCode: r.hubTicketCode } : null; },
    insert: async (row) => { rows.push(row); },
  };
}
let ids = 0;
const deps = (over = {}) => ({
  reporter, hub: { base: 'https://hub.example.test/', key: HUB_KEY }, store: fakeStore(), fetch: fakeHub().fetch, now: NOW, mcpVersion: '1.5.0',
  newId: () => `mcpf_test_${++ids}`, ...over,
});

test('the hub call: URL, method, headers and body', async () => {
  const hub = fakeHub();
  const store = fakeStore();
  const o = await W.reportWrongAnswer(deps({ fetch: hub.fetch, store }), ARGS);
  assert.ok(o.ok && o.status === 200 && o.text.includes('CONTS-0042'));
  assert.equal(hub.calls.length, 1);
  const c = hub.calls[0];
  assert.equal(c.url, 'https://hub.example.test/api/v1/sys/tickets');
  assert.equal(c.init.method, 'POST');
  const h = c.init.headers;
  assert.equal(h.Authorization, `Bearer ${HUB_KEY}`);
  assert.equal(h['X-Reporter-Id'], 'zztest-user-1', 'X-Reporter-Id is the ERP user id from the session');
  assert.equal(h['X-Person-Name'], 'ZZTEST Staff');
  assert.equal(h['X-Person-Email'], reporter.email);
  assert.equal(h['X-Person-Company'], 'The Conts');
  assert.equal(h['X-Person-Department'], 'Operations');
  const b = c.body;
  assert.equal(b.type, 'bug');
  assert.equal(b.priority, 'medium');
  assert.equal(b.source_kind, 'mcp_error');
  assert.equal(b.idempotency_key, sha(`occupancy this month? mail [email]|zztest-user-1|2026-12-16`));
  for (const k of ['system', 'call_id', 'mcp_version', 'metric_id', 'metric_definition', 'mcp_value', 'staff_value']) assert.ok(k in b.meta, `meta.${k}`);
  assert.equal(b.meta.system, 'CONTS');
  assert.equal(b.meta.mcp_value, '71%');
  assert.equal(b.meta.staff_value, '68%');
  assert.ok(!JSON.stringify(b).includes('boss@example.test'), 'an email in the question is scrubbed before it leaves');
  assert.equal(store.rows[0].status, 'filed');
  assert.equal(store.rows[0].hubTicketCode, 'CONTS-0042');
  const hub2 = fakeHub();
  await W.reportWrongAnswer(deps({ fetch: hub2.fetch }), { ...ARGS, question: 'other', reporter_id: 'someone-else' });
  assert.equal(hub2.calls[0].init.headers['X-Reporter-Id'], 'zztest-user-1', 'a reporter argument is ignored');
});

test('idempotency: call id or question, person, Malaysia day; a repeat returns the request already filed', async () => {
  assert.equal(await W.idempotencyKey('Q', 'p1', new Date('2026-12-16T17:00:00Z')), sha('q|p1|2026-12-17'), 'Malaysia day (UTC+8)');
  const hub = fakeHub();
  const store = fakeStore();
  const d = deps({ fetch: hub.fetch, store });
  await W.reportWrongAnswer(d, { ...ARGS, call_id: 'mcpl_abc123' });
  assert.equal(hub.calls[0].body.idempotency_key, sha('mcpl_abc123|zztest-user-1|2026-12-16'));
  const again = await W.reportWrongAnswer(d, { ...ARGS, call_id: 'mcpl_abc123', question: 'asked differently' });
  assert.ok(again.ok && again.structured.duplicate === true);
  assert.equal(hub.calls.length, 1, 'the hub is not called a second time');
  const o = await W.reportWrongAnswer(deps({ fetch: fakeHub(() => ({ status: 200, body: { code: 'CONTS-0042' } })).fetch }), ARGS);
  assert.equal(o.structured.duplicate, true, "the hub's 200 is the existing request");
});

test('20 a person a day, one constant', async () => {
  const hub = fakeHub();
  const o = await W.reportWrongAnswer(deps({ fetch: hub.fetch, store: fakeStore(20) }), ARGS);
  assert.equal(o.status, 429);
  assert.equal(hub.calls.length, 0);
  assert.ok((await W.reportWrongAnswer(deps({ store: fakeStore(19) }), ARGS)).ok);
  assert.equal(W.WRONG_ANSWER.perDay, 20);
});

test('no hub key: "IT must set the hub key", the attempt logged, nothing sent', async () => {
  const hub = fakeHub();
  const store = fakeStore();
  const o = await W.reportWrongAnswer(deps({ hub: null, fetch: hub.fetch, store }), ARGS);
  assert.equal(o.status, 501);
  assert.match(o.text, /IT must set the hub key/);
  assert.equal(store.rows[0].status, 'hub_not_configured');
  assert.equal(hub.calls.length, 0);
  assert.equal(W.errorClassOf(o.status, o.ok, o.note), 'not_configured');
});

test('hub down, 500 or 401: not filed, logged, the key never shown or logged', async () => {
  const warn = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.join(' '));
  try {
    for (const answer of [() => new Error(`refused ${HUB_KEY}`), () => ({ status: 500, body: {} }), () => ({ status: 401, body: { error: 'Invalid API key' } })]) {
      const store = fakeStore();
      const o = await W.reportWrongAnswer(deps({ fetch: fakeHub(answer).fetch, store }), { ...ARGS, mcp_value: '77123', staff_value: '88456' });
      assert.equal(o.status, 502);
      assert.equal(store.rows[0].status, 'hub_failed');
      const logged = JSON.stringify({ note: o.note, target: o.target, q: o.questionRedacted, m: o.metricIds, text: o.text });
      for (const leak of [HUB_KEY, '77123', '88456', 'boss@example.test']) assert.ok(!logged.includes(leak), leak);
    }
  } finally { console.warn = warn; }
  assert.ok(!said.join(' ').includes(HUB_KEY), 'the server log line never holds the key');
});

test('redaction: the logged question keeps what was asked, never secrets or values', () => {
  const raw = 'Arrears for ali@example.test 0123456789 IC 900101-14-5678 card 4111 1111 1111 1111 acct 1234567890123 passport A12345678 ' +
    'token sk-live_abcdefghijklmnop RM 12,345.60 total 98765 on 2026-12-16 hub_CONTS_zzzzzzzzzzzzzzzzzzzz';
  const r = W.redactQuestion(raw);
  for (const leak of ['ali@example.test', '0123456789', '900101', '4111', '1234567890123', 'A12345678', 'sk-live', '12,345', '98765', 'hub_CONTS']) assert.ok(!r.includes(leak), leak);
  assert.ok(r.startsWith('Arrears for') && r.includes('2026'));
  assert.equal(W.redactQuestion('word '.repeat(200)).length, 300);
  assert.equal(W.questionOf({ query: 'Tan 0129998888' }), 'Tan [number]');
  assert.equal(W.questionOf({ id: 'reservation:1' }), '');
  assert.equal(W.QUESTION_RETENTION_DAYS, 180);
  assert.equal(W.clientVersionOf('Claude-User/1.0\r\n'), 'Claude-User/1.0');
});

test('the tool: read tier, says when to use it; explain_error offers it when nothing matches', () => {
  const t = W.WRONG_ANSWER_TOOL;
  assert.equal(t.name, 'report_wrong_answer');
  assert.match(t.description, /disagrees with the number the AI gave/);
  assert.equal(t.annotations.destructiveHint, false);
  assert.deepEqual(t.inputSchema.required, ['question', 'mcp_value', 'staff_value']);
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.match(src, /\.\.\.AUDIT_TRAIL_TOOLS,\n {2}WRONG_ANSWER_TOOL,/, 'listed in TOOLS');
  const miss = H.explainError({ text: 'zq qz something nobody wrote' });
  assert.equal(miss.matched, false);
  assert.match(JSON.stringify(miss.value), /report_wrong_answer/);
});

test('migration 0536 and the store SQL on real SQL: the new columns, mcp_feedback, the 180-day clear', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const strip = (f) => fs.readFileSync(new URL(`../../migrations-pg/${f}`, import.meta.url), 'utf8')
    .split('\n').filter(l => !/^\s*(set local|select demo\.sync|GRANT |ALTER TABLE .* OWNER TO)/i.test(l)).join('\n');
  await db.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  await db.exec("INSERT INTO users VALUES ('zztest-user-1')");
  await db.exec(strip('0378_mcp_connector.sql'));
  await db.exec(strip('0536_mcp_feedback_pos.sql'));
  await db.exec(strip('0536_mcp_feedback_pos.sql')); // re-run is safe
  const q = async (sql, ...args) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
  const old = new Date(NOW.getTime() - 200 * 86_400_000).toISOString();
  await q(`INSERT INTO mcp_calls (id, user_id, tool, ok, created_at, question_redacted, metric_ids, error_class, client_version)
    VALUES ('c1', 'zztest-user-1', 'search', 1, ?, 'Tan [number]', string_to_array(?::text, ','), NULL, 'Claude-User/1.0')`, old, 'occupancy,adr');
  await q(`INSERT INTO mcp_calls (id, user_id, tool, ok, created_at, question_redacted, metric_ids) VALUES ('c2', 'zztest-user-1', 'search', 1, ?, 'recent', string_to_array(?::text, ','))`, NOW.toISOString(), null);
  const [c1] = await q("SELECT metric_ids, client_version FROM mcp_calls WHERE id = 'c1'");
  assert.deepEqual(c1.metric_ids, ['occupancy', 'adr']);
  const [c2] = await q("SELECT metric_ids FROM mcp_calls WHERE id = 'c2'");
  assert.equal(c2.metric_ids, null);
  const cutoff = new Date(NOW.getTime() - 180 * 86_400_000).toISOString();
  await q('UPDATE mcp_calls SET question_redacted = NULL WHERE id IN (SELECT id FROM mcp_calls WHERE question_redacted IS NOT NULL AND created_at < ? LIMIT ?) RETURNING id', cutoff, 5000);
  const rows = await q('SELECT id, question_redacted FROM mcp_calls ORDER BY id');
  assert.deepEqual(rows.map(r => [r.id, r.question_redacted]), [['c1', null], ['c2', 'recent']], 'only old text is cleared; no row is deleted');
  await q(`INSERT INTO mcp_feedback (id, call_id, kind, metric_id, mcp_value, staff_value, staff_id, idempotency_key, hub_ticket_code, status, question_redacted, created_at)
    VALUES ('f1', NULL, 'wrong_number', 'occupancy', '71%', '68%', 'zztest-user-1', 'k1', 'CONTS-1', 'filed', 'q', ?)`, NOW.toISOString());
  const [{ n }] = await q('SELECT count(*)::int AS n FROM mcp_feedback WHERE staff_id = ? AND created_at > ?', 'zztest-user-1', cutoff);
  assert.equal(n, 1);
  await db.close();
});

test('a refused call keeps why, without what somebody typed', () => {
  const why = (text, note = '', ok = false) => W.noteOrRefusal(note, ok, { type: 'text', text });
  assert.equal(why('"start_date" is required.'), '"start_date" is required.');
  assert.equal(why(JSON.stringify({ refused: 'This switch is off.' })), 'This switch is off.');
  const kept = why('No guest "ZZTEST Ali" with 0123456789, ali@example.test, RM 12,345.60.');
  for (const leak of ['Ali', '0123456789', 'ali@', '12,345']) assert.ok(!kept.includes(leak), kept);
  assert.equal(why('Wait.', 'rate limited'), 'rate limited');
  assert.equal(why('Fine.', '', true), '');
});
