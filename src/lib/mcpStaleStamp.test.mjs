// node --test src/lib/mcpStaleStamp.test.mjs. Drill, 25 Dec 2026: an owner or unit change could never be approved,
// because the page it is read from stamps the current time on every answer and the check before Approve compared that
// too. The real propose and approve code, on answers shaped like the real ones. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const X = await import('../../functions/_lib/mcpChange.ts');
const { WRITE_MODULES } = await import('../../functions/_lib/mcpCatalog.ts');
const ON = { main: true, high: true, modules: Object.fromEntries(WRITE_MODULES.map(m => [m, true])) };

/** The answers as the routes give them: a new generatedAt on every read. */
const answers = {
  '/api/owners': { month: '2026-12', detailsReady: true, data: [{ id: 'ZZTEST-O1', displayName: 'ZZTEST Tan', email: 'zztest@example.invalid', units: [] }] },
  '/api/units/detail': { unit: { id: 'ZZTEST-U1', unitNumber: 'ZZTEST-A-1', propertyName: 'ZZTEST Tower', readiness: 'ready' }, stays: [], tasks: [] },
  '/api/units/ZZTEST-U1/contract': { month: '2026-11', unit: { id: 'ZZTEST-U1', label: 'ZZTEST Tower A-1' }, current: { contractCode: 'PS', feePct: 20 }, history: [] },
};

function erp() {
  const st = { data: structuredClone(answers), rows: new Map(), writes: 0, n: 0 };
  const read = async path => {
    const r = st.data[path.split('?')[0]];
    return r ? { ok: true, status: 200, value: { generatedAt: new Date(1.8e12 + ++st.n * 1000).toISOString(), ...structuredClone(r) } } : { ok: false, status: 404, message: 'Not found' };
  };
  const common = { switches: async () => ON, read, audit: async () => {}, finishPending: async () => {}, write: async () => { st.writes++; return { status: 200, body: { ok: true } }; } };
  return {
    st,
    propose: { ...common, ready: async () => true, can: async () => true, readRaw: read, createPending: async x => { const id = `mcpx_zztest${++st.n}`; st.rows.set(id, x); return { id, expiresAt: '2099-01-01T00:00:00Z' }; }, peekPending: async () => null, arm: async () => null, consumePending: async () => null },
    approve: { ...common, reject: async () => false, claim: async id => { const x = st.rows.get(id); st.rows.delete(id); return x ? { id, kind: 'change', payload: x.payload, summary: x.summary, actionId: x.actionId } : null; } },
  };
}

const CASES = [
  ['owners_update', { id: 'ZZTEST-O1' }, { displayName: 'ZZTEST Tan Ah Kow' }],
  ['owners_delete', { id: 'ZZTEST-O1' }, {}],
  ['units_update', { id: 'ZZTEST-U1' }, { bedrooms: 2 }],
  ['units_delete', { id: 'ZZTEST-U1' }, {}],
  ['units_contract_extend', { id: 'ZZTEST-U1' }, { startsOn: '2027-01-01', endsOn: '2027-12-31' }],
];

for (const [action_id, target, changes] of CASES) {
  test(`${action_id}: approved when nothing but the time of reading changed`, async () => {
    const { st, propose, approve } = erp();
    const p = await X.proposeChange(propose, { action_id, target, changes });
    assert.equal(p.ok, true, p.message);
    const r = await X.approveChange(approve, p.body.confirmationId);
    assert.equal(r.ok, true, r.message);
    assert.equal(st.writes, 1);
  });
}

for (const [action_id, target, changes, edit] of [
  ['units_contract_extend', { id: 'ZZTEST-U1' }, { startsOn: '2027-01-01', endsOn: '2027-12-31' }, d => { d['/api/units/ZZTEST-U1/contract'].current.feePct = 22; }],
  ['units_update', { id: 'ZZTEST-U1' }, { bedrooms: 2 }, d => { d['/api/units/detail'].unit.readiness = 'dirty'; }],
  ['owners_update', { id: 'ZZTEST-O1' }, { displayName: 'ZZTEST New' }, d => { d['/api/owners'].data[0].email = 'other@example.invalid'; }],
]) {
  test(`${action_id}: a colleague's real change is still refused`, async () => {
    const { st, propose, approve } = erp();
    const p = await X.proposeChange(propose, { action_id, target, changes });
    assert.equal(p.ok, true, p.message);
    edit(st.data);
    const r = await X.approveChange(approve, p.body.confirmationId);
    assert.equal(r.status, 409);
    assert.match(r.message, /record changed/);
    assert.equal(st.writes, 0);
  });
}

test("a record's own generatedAt is part of the record", async () => {
  const a = await X.recordHash({ id: 'ZZTEST-S1', generatedAt: '2026-12-01' });
  assert.notEqual(a, await X.recordHash({ id: 'ZZTEST-S1', generatedAt: '2026-12-02' }), 'a statement made again is a change');
  assert.notEqual(await X.recordHash({ generatedAt: 'x', data: [{ id: 'S', generatedAt: '1' }] }), await X.recordHash({ generatedAt: 'x', data: [{ id: 'S', generatedAt: '2' }] }));
});
