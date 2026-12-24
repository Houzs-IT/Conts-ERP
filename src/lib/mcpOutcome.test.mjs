// node --test src/lib/mcpOutcome.test.mjs. Drill, 25 Dec 2026: statements, payouts and guest messages were reported
// "Done" even when all of them failed, because the failures sit inside a successful answer. Answers below have the shapes
// the routes really send. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { outcomeOf, OUTCOME_READERS } = await import('../../functions/_lib/mcpOutcome.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const C = await import('../../functions/_lib/mcpCatalog.ts');

const state = (id, reply, body) => outcomeOf(id, reply, body).state;
const detail = (id, reply, body) => outcomeOf(id, reply, body).detail;
const ids = { statementIds: ['S1', 'S2'] };

test('every action read here exists in the catalogue', () => {
  for (const id of OUTCOME_READERS) assert.ok(C.catalogEntry(id), id);
});

test('several records: all, some, none, and ones the answer does not mention', () => {
  assert.equal(state('payouts_create', { created: 2, skipped: [] }, ids), 'done');
  assert.equal(state('payouts_create', { created: 1, skipped: [{ id: 'S2', reason: 'No bank details on file for this owner.' }] }, ids), 'partly');
  assert.match(detail('payouts_create', { created: 1, skipped: [{ id: 'S2', reason: 'No bank details on file for this owner.' }] }, ids), /1 payout created, 1 not \(S2: No bank details/);
  assert.equal(state('payouts_create', { created: 0, skipped: [{ id: 'S1', reason: 'x' }, { id: 'S2', reason: 'x' }] }, ids), 'nothing');
  assert.match(detail('payouts_create', { created: 1, skipped: [] }, ids), /1 payout not found/);
  assert.equal(state('statements_finalise', { finalised: 0, failed: [{ id: 'S1', reason: 'x' }] }, { statementIds: ['S1'] }), 'nothing');
  assert.equal(state('reservations_mark_paid_out', { recorded: 1, total: 100, skipped: [{ id: 'R2', ref: 'BK-2', reason: 'Nothing outstanding.' }] }, { ids: ['R1', 'R2'] }), 'partly');
  assert.equal(state('reservations_import', { created: 1, failed: [], effects: { channels: { queued: 0, not_linked: 0, failed: 1 } } }, { rows: [{}] }), 'partly');
});

test('statements marked sent whose email did not go out are not "done", nor to be proposed again', () => {
  const r = { sent: 2, failed: [], notEmailed: [{ id: 'S2', reason: 'This account has no email address.' }] };
  assert.equal(state('statements_send', r, ids), 'partly');
  assert.match(detail('statements_send', r, ids), /did not reach 1 owner.*do not propose them again/);
  assert.equal(state('statements_send', { sent: 2, failed: [], notEmailed: [] }, ids), 'done');
});

test('a guest message that did not go out: never "propose it again", Retry in Messages instead', () => {
  assert.equal(state('messages_create', { id: 'M', delivery: 'sent' }), 'done');
  for (const delivery of ['failed', 'queued', 'not_linked']) {
    const o = outcomeOf('messages_create', { id: 'M', delivery, reason: 'ZZTEST reason.' });
    assert.equal(o.state, 'partly', delivery);
    assert.match(o.detail, /ZZTEST reason/);
    assert.match(o.detail, /Do not propose it again/);
  }
  assert.match(detail('messages_create', { delivery: 'failed' }), /Retry/);
  assert.equal(state('reviews_reply', { ok: true, post: null }), 'partly');
  assert.equal(state('reviews_reply', { ok: true, post: { state: 'sent' } }), 'done');
  assert.equal(state('owners_notify', { ok: true, delivery: 'failed' }), 'partly');
});

test('bulk prices: a trial run, nothing written, and booking sites not told', () => {
  assert.equal(state('rates_bulk', { ok: true, dryRun: true, written: 0 }), 'nothing');
  assert.equal(state('rates_bulk', { ok: true, written: 0, skipped: { agoda: 2 } }), 'nothing');
  assert.equal(state('rates_bulk', { ok: true, written: 5, skipped: {}, syncFailed: 1 }), 'partly');
  assert.equal(state('rates_bulk', { ok: true, written: 5, skipped: {}, syncFailed: 0 }), 'done');
});

/** The real propose, approve and run, with the route answering `status` + `reply`. */
async function run(status, reply) {
  const ON = { main: true, high: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])) };
  let row, finished; const audits = [];
  const rec = { id: 'ZZTEST-M1', body: 'ZZTEST hello', deliveryState: 'failed' };
  const read = async () => ({ ok: true, status: 200, value: structuredClone(rec) });
  const common = { switches: async () => ON, read, audit: async a => { audits.push(a); }, finishPending: async (_id, o) => { finished = o; }, write: async () => ({ status, body: reply }) };
  const p = await X.proposeChange({ ...common, ready: async () => true, can: async () => true, readRaw: read, createPending: async x => { row = x; return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; } }, { action_id: 'messages_retry', target: { id: 'ZZTEST-M1' }, changes: {} });
  assert.equal(p.ok, true, p.message);
  const r = await X.approveChange({ ...common, reject: async () => false, claim: async id => ({ id, kind: 'change', payload: row.payload, summary: row.summary, actionId: row.actionId }) }, 'mcpx_zztest1');
  return { r, finished, audits };
}

test('end to end: sent, saved but not delivered, and a server error', async () => {
  const ok = await run(200, { id: 'ZZTEST-M1', delivery: 'sent', reason: null });
  assert.match(ok.r.body.message, /^Done:/);

  const part = await run(200, { id: 'ZZTEST-M1', delivery: 'failed', reason: 'No phone number.' });
  assert.equal(part.r.ok, true, 'stays recorded as carried out');
  assert.equal(part.r.body.partly, true);
  assert.match(part.r.body.message, /^Partly done:.*NOT delivered \(No phone number\)/);
  assert.doesNotMatch(part.r.body.message, /^Done/);
  assert.equal(part.finished, 'done');
  assert.ok(part.audits.some(a => a.after?.outcome === 'partly'), 'History says so too');

  const bad = await run(500, { error: { message: 'relation "x" does not exist' } });
  assert.equal(bad.r.ok, false);
  assert.match(bad.r.message, /not known whether it was done/);
  assert.doesNotMatch(bad.r.message, /Not done|relation/);
});

test('the send route names the emails that did not go out', () => {
  const src = readFileSync(new URL('../../functions/api/statements/send.ts', import.meta.url), 'utf8');
  assert.match(src, /mail\.state !== 'sent'\) notEmailed\.push/);
  assert.match(src, /notEmailed,\n {2}\}\);/);
});
