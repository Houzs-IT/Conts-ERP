// node --test src/lib/mcpFindRecord.test.mjs. Drill, 25 Dec 2026: leave decisions, penalties, guest reviews, banks,
// contract types, bed sizes, layout types, renovation workers, older reviews and older receipts were always "not found",
// because the row was looked for in the wrong list, by the wrong word, or on the first page only. The real propose code
// on answers shaped as the routes give them. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const X = await import('../../functions/_lib/mcpChange.ts');
const { CATALOG, WRITE_MODULES, paramNames } = await import('../../functions/_lib/mcpCatalog.ts');
const ON = { main: true, high: true, modules: Object.fromEntries(WRITE_MODULES.map(m => [m, true])) };

const byId = (rows, key = 'id') => q => ({ data: rows.filter(r => !q?.id || r[key] === q.id).slice(0, q?.id ? undefined : 1) });
const answers = {
  // The people come before the leaves, as in functions/api/leaves/index.ts.
  '/api/leaves': () => ({ year: 2026, today: '2026-12-25', people: [{ employee: { id: 'ZZTEST-E1' }, balances: [] }], holidays: [{ date: '2026-12-25', name: 'ZZTEST' }], leaves: [{ id: 'ZZTEST-L1', name: 'ZZTEST Siti', status: 'pending', days: 2 }] }),
  '/api/penalties': () => ({ data: [{ id: 'ZZTEST-P1', penaltyNo: 'PEN-ZZ1', status: 'pending', reason: 'ZZTEST' }] }),
  '/api/reviews/guest-reviews': q => ({ view: q.view, data: q.view === 'all' ? [{ reservationId: 'ZZTEST-R1', guestName: 'ZZTEST Lee', review: { id: 'ZZTEST-GR1', state: 'needs_approval' } }] : [] }),
  '/api/banks': () => ({ data: [{ code: 'ZZBANK', name: 'ZZTEST Bank', isActive: true }] }),
  '/api/contract-types': () => ({ data: [{ code: 'ZZPS', label: 'ZZTEST Profit share', isActive: true }] }),
  '/api/unit-bed-sizes': () => ({ data: [{ key: 'zzking', label: 'ZZTEST King', isActive: true }] }),
  '/api/unit-layout-types': () => ({ data: [{ key: 'zzduplex', label: 'ZZTEST Duplex', isActive: true }] }),
  '/api/employees': () => ({ data: [{ id: 'ZZTEST-E9', renovatorId: null, name: 'ZZTEST Other' }, { id: 'ZZTEST-E1', renovatorId: 'ZZTEST-RV1', name: 'ZZTEST Ahmad', isActive: true }] }),
  // The wanted row is not the newest one: only a read by id finds it.
  '/api/reviews': byId([{ id: 'ZZTEST-NEW', guestName: 'ZZTEST New' }, { id: 'ZZTEST-V1', guestName: 'ZZTEST Wong', reply: null }]),
  '/api/guest-documents': byId([{ id: 'ZZTEST-NEW', number: 'ZZ-R-2' }, { id: 'ZZTEST-D1', number: 'ZZ-R-1', voidedAt: null }]),
};

async function propose(action_id, target, changes) {
  const rows = [];
  const read = async (path, query) => { const f = answers[path]; return f ? { ok: true, status: 200, value: structuredClone(f(query ?? {})) } : { ok: false, status: 404, message: 'Not found' }; };
  const p = await X.proposeChange({
    switches: async () => ON, read, readRaw: read, audit: async () => {}, ready: async () => true, can: async () => true,
    createPending: async x => { rows.push(x); return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; }, write: async () => assert.fail('nothing is written while proposing'),
  }, { action_id, target, changes });
  return { p, row: rows[0] };
}

for (const [action, target, changes, name, entity] of [
  ['leaves_decide', { id: 'ZZTEST-L1' }, { decision: 'approved' }, 'ZZTEST Siti', 'ZZTEST-L1'],
  ['penalties_decide', { id: 'ZZTEST-P1', action: 'reject' }, { reason: 'ZZTEST' }, 'PEN-ZZ1 (reject)', 'ZZTEST-P1'],
  ['reviews_guest_reviews_decide', { id: 'ZZTEST-GR1', action: 'discard' }, {}, 'ZZTEST Lee (discard)', 'ZZTEST-GR1'],
  ['banks_update', { code: 'ZZBANK' }, { name: 'ZZTEST Bank 2' }, 'ZZBANK', 'ZZBANK'],
  ['contract_types_update', { code: 'ZZPS' }, { label: 'ZZTEST PS' }, 'ZZPS', 'ZZPS'],
  ['unit_bed_sizes_update', { key: 'zzking' }, { label: 'ZZTEST Super king' }, 'zzking', 'zzking'],
  ['unit_layout_types_update', { key: 'zzduplex' }, { label: 'ZZTEST Loft' }, 'zzduplex', 'zzduplex'],
  ['employees_renovators_update', { id: 'ZZTEST-RV1' }, { isActive: false }, 'ZZTEST Ahmad', 'ZZTEST-RV1'],
  ['reviews_reply', { id: 'ZZTEST-V1' }, { body: 'ZZTEST thank you' }, 'ZZTEST Wong', 'ZZTEST-V1'],
  ['reviews_draft', { id: 'ZZTEST-V1' }, {}, 'ZZTEST Wong', 'ZZTEST-V1'],
  ['guest_documents_void', { id: 'ZZTEST-D1' }, { reason: 'ZZTEST' }, 'ZZ-R-1', 'ZZTEST-D1'],
]) {
  test(`${action}: finds the record and names it`, async () => {
    const { p, row } = await propose(action, target, changes);
    assert.equal(p.ok, true, p.message);
    assert.ok(JSON.stringify([row.summary, row.payload.label]).includes(name), row.payload.label);
    assert.equal(row.payload.entityId, entity);
  });
  test(`${action}: another reference is still not found`, async () => {
    const wrong = Object.fromEntries(Object.entries(target).map(([k, v]) => [k, k === 'action' ? v : 'ZZTEST-NONE']));
    const { p } = await propose(action, wrong, changes);
    assert.equal(p.status, 404);
  });
}

test("an :action is never taken for the record's reference, and a :code or :key names the field it matches", () => {
  for (const e of CATALOG.filter(x => x.tier !== 'excluded' && x.read && !x.showsSentOnly)) {
    const names = paramNames(e.path), last = names.at(-1);
    if (!last || e.read.includes(`:${last}`)) continue;
    if (last === 'action') assert.ok(e.row?.param, e.id);
    if (last === 'code' || last === 'key') assert.equal(e.row?.match, last, e.id);
  }
});

test('the lists read by id take ?id= in the route itself, as a bound value', () => {
  for (const [f, sql] of [['reviews', 'v.id = ?'], ['guest-documents', 'd.id = ?']]) {
    const src = readFileSync(new URL(`../../functions/api/${f}/index.ts`, import.meta.url), 'utf8');
    assert.ok(src.includes("searchParams.get('id')") && src.includes(sql), f);
  }
  assert.ok(readFileSync(new URL('../../functions/_lib/guestReviews.ts', import.meta.url), 'utf8').includes("'gr.id = ?'"));
});
