// node --test src/lib/mcpRecords.test.mjs. Drill, 25 Dec 2026: "create payouts" and "send statements" showed the person
// only internal ids, and nothing was compared at Approve. The real propose and approve code. Synthetic data (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const R = await import('../../functions/_lib/mcpRecords.ts');
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const V = await import('../../functions/api/ai-connector/approvals/index.ts');
const { idList } = await import('../../functions/_lib/idList.ts');
const B = await import('../../functions/_lib/bookingList.ts');
const ON = { main: true, high: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])) };

const DATA = {
  '/api/statements': [
    { id: 'ZZS1', ownerName: 'ZZTEST Tan', period: '2026-11', state: 'sent', netPayout: 123400 },
    { id: 'ZZS2', ownerName: 'ZZTEST Lim', period: '2026-11', state: 'sent', netPayout: 5000 },
  ],
  '/api/payouts': [{ id: 'ZZP1', ownerName: 'ZZTEST Tan', period: '2026-11', state: 'pending', amount: 123400 }],
  '/api/reservations': [{ id: 'ZZR1', externalRef: 'ZZ-REF', guestName: 'ZZTEST Guest', channel: 'airbnb', checkIn: '2026-11-01', checkOut: '2026-11-03', state: 'checked_out', outstanding: 20000 }],
};
function erp() {
  const st = { data: structuredClone(DATA), writes: [], row: null, asked: [] };
  const read = async (path, q = {}) => {
    st.asked.push([path, q]);
    const ids = String(q.ids ?? '').split(',');
    return st.data[path] ? { ok: true, status: 200, value: { generatedAt: String(Math.random()), data: st.data[path].filter(x => ids.includes(x.id)) } } : { ok: false, status: 404, message: 'Not found' };
  };
  const common = { switches: async () => ON, read, audit: async () => {}, finishPending: async () => {}, write: async (_c, r) => { st.writes.push(r); return { status: 200, body: { created: 2, skipped: [] } }; } };
  return {
    st, propose: a => X.proposeChange({ ...common, ready: async () => true, can: async () => true, readRaw: read, createPending: async x => { st.row = x; return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; } }, a),
    approve: () => X.approveChange({ ...common, reject: async () => false, claim: async id => ({ id, kind: 'change', payload: st.row.payload, summary: st.row.summary, actionId: st.row.actionId }) }, 'mcpx_zztest1'),
  };
}

test('every action here is a real one with that field', () => {
  for (const [id, r] of Object.entries(R.RECORD_RULES)) assert.ok(C.catalogEntry(id)?.body.includes(r.key), id);
});

test('the card names the owner, month, state and amount, and the total', async () => {
  const { st, propose, approve } = erp();
  const p = await propose({ action_id: 'payouts_create', changes: { statementIds: ['ZZS1', 'ZZS2'] } });
  assert.equal(p.ok, true, p.message);
  assert.match(p.body.summary, /2 records as they are now, total RM 1,284\.00/);
  assert.match(p.body.summary, /Statement 1: ZZTEST Tan, 2026-11, sent, RM 1,234\.00/);
  const rows = V.withRecords(st.row.payload.records, [{ field: 'statementIds', now: null, after: ['ZZS1', 'ZZS2'] }]);
  assert.equal(rows[0].field, 'Total');
  assert.match(rows[1].now, /ZZTEST Tan/);
  assert.equal(rows.at(-1).field, 'statementIds', 'what is sent is still shown');
  assert.equal((await approve()).ok, true);
  assert.deepEqual(st.writes[0].body, { statementIds: ['ZZS1', 'ZZS2'] });
});

for (const [what, edit] of [
  ['amount', s => { s.data['/api/statements'][0].netPayout = 999; }], ['owner', s => { s.data['/api/statements'][0].ownerName = 'ZZTEST Other'; }],
  ['state', s => { s.data['/api/statements'][1].state = 'provisional'; }], ['record itself', s => { s.data['/api/statements'].pop(); }],
]) {
  test(`refused at Approve when the ${what} changed`, async () => {
    const { st, propose, approve } = erp();
    assert.equal((await propose({ action_id: 'payouts_create', changes: { statementIds: ['ZZS1', 'ZZS2'] } })).ok, true);
    edit(st);
    const r = await approve();
    assert.equal(r.status, 409);
    assert.equal(st.writes.length, 0);
  });
}

test('an unknown id, no id, or too many: never proposed', async () => {
  const { st, propose } = erp();
  const lost = await propose({ action_id: 'payouts_create', changes: { statementIds: ['ZZS1', 'NOPE'] } });
  assert.match(lost.message, /1 of the 2 records was not found.*NOPE/);
  assert.equal((await propose({ action_id: 'payouts_create', changes: { statementIds: [] } })).ok, false);
  assert.match((await propose({ action_id: 'payouts_create', changes: { statementIds: Array.from({ length: 201 }, (_, i) => `Z${i}`) } })).message, /smaller groups/);
  assert.equal(st.row, null);
});

test('payout runs, one payout, and reservations marked paid out', async () => {
  const { propose } = erp();
  assert.match((await propose({ action_id: 'payouts_run', changes: { payoutIds: ['ZZP1'] } })).body.summary, /The record as it is now, total RM 1,234\.00.*\nPayout 1: ZZTEST Tan, 2026-11, pending/);
  assert.match((await propose({ action_id: 'payouts_update', changes: { id: 'ZZP1', state: 'paid' } })).body.summary, /Payout 1: ZZTEST Tan/);
  assert.match((await propose({ action_id: 'reservations_mark_paid_out', changes: { ids: ['ZZR1'], receivedOn: '2026-12-01' } })).body.summary, /Reservation 1: ZZ-REF, ZZTEST Guest, airbnb.*RM 200\.00/);
});

test('?ids= lists exact records, bound as values, 100 at most', () => {
  const u = ids => new URL(`https://zztest.example.invalid/x?view=all&size=100&ids=${encodeURIComponent(ids)}`);
  assert.deepEqual(idList(u("a, b,,a,x' OR 1=1")), ['a', 'b', "x' OR 1=1"]);
  assert.equal(idList(u(Array.from({ length: 150 }, (_, i) => i).join(','))).length, 100);
  const q = B.parseListQuery(u("a,x' OR 1=1"));
  assert.match(q.where, /r\.id IN \(\?, \?\)/);
  assert.ok(!q.where.includes('1=1') && q.args.includes("x' OR 1=1"));
  assert.equal(q.view, 'all');
  assert.equal(q.pageSize, 100);
});
