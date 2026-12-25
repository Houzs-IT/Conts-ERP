// node --test src/lib/mcpMoney.test.mjs. Drill, 25 Dec 2026: "charge RM120" sent as 120 showed "amount: 120" on the
// card and saved RM 1.20. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const M = await import('../../functions/_lib/mcpMoney.ts');
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const V = await import('../../functions/api/ai-connector/approvals/index.ts');

const LOOKS = /amount|price|cost|charge|fee|rent|salary|pay$|deposit|value|refund|bonus|wage|rate$|limit|total/i;
/** Checked against the route: not an amount of money (or its amounts are inside and end in Sen, or are ringgit text). */
const NOT_MONEY = {
  chargeTo: 'who pays', paymentId: 'an id', splitValue: 'a percent for a profit share, else a plain number', defaultManagementFeePct: 'a percent',
  hasFixedOwnerAmount: 'yes or no', hasRentOutGrid: 'yes or no', parentUnitId: 'an id', parentId: 'an id', parentExpenseId: 'an id', salaryEffectiveFrom: 'a date',
};

test('every money-looking field of every offered action is settled one way or the other', () => {
  const left = [];
  for (const e of C.CATALOG) {
    if (e.tier === 'excluded' || !Array.isArray(e.body)) continue;
    for (const k of e.body) {
      if (!LOOKS.test(k) || /[a-z]Sen$/.test(k) || k in NOT_MONEY) continue;
      if (!(M.MONEY[e.id] ?? []).some(p => p.split('.')[0] === k)) left.push(`${e.id}: ${k}`);
    }
  }
  assert.deepEqual(left, [], 'check the route, then add it to MONEY or NOT_MONEY');
});

test('every path in the list belongs to a real action and one of its fields', () => {
  for (const [id, paths] of Object.entries(M.MONEY)) {
    const e = C.catalogEntry(id);
    assert.ok(e, id);
    if (Array.isArray(e.body)) for (const p of paths) assert.ok(e.body.includes(p.split('.')[0]), `${id}: ${p}`);
  }
});

test('shown as RM, sent as it was; counts and percents untouched', () => {
  const body = { unitIds: ['U'], minStay: 2, adjustPct: 10, lines: [{ from: '2026-12-01', baseRate: 12000, minStay: 3 }] };
  const shown = M.withRm('rates_bulk', body);
  assert.equal(shown.lines[0].baseRate, 'RM 120.00 (12000 sen)');
  assert.deepEqual([shown.minStay, shown.adjustPct, shown.lines[0].minStay], [2, 10, 3]);
  assert.equal(body.lines[0].baseRate, 12000, 'the body itself is not changed');
  assert.equal(M.withRm('finance_unit_pnl_limits_set', { lines: { cleaning: { pctMax: 20, perNightMax: 5000 } } }).lines.cleaning.perNightMax, 'RM 50.00 (5000 sen)');
  assert.equal(M.withRm('finance_unit_pnl_limits_set', { lines: { cleaning: { pctMax: 20 } } }).lines.cleaning.pctMax, 20);
  assert.equal(M.withRm('penalties_create', { lines: [{ amountSen: 500 }] }).lines[0].amountSen, 'RM 5.00 (500 sen)', 'a Sen key needs no entry');
  assert.equal(M.withRm('statements_adjust', { amount: -2550 }).amount, '-RM 25.50 (-2550 sen)');
  assert.equal(M.withRm('expenses_create', { amount: null }).amount, null);
});

const ON = { main: true, high: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])) };
const deps = made => ({ ready: async () => true, switches: async () => ON, can: async () => true, audit: async () => {}, read: async () => ({ ok: true, status: 200, value: { id: 'ZZTEST-R1', externalRef: 'ZZTEST-R1' } }),
  createPending: async p => { made.push(p); return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; } });

test('the card, the approval page and the action list all say it', async () => {
  const made = [];
  const p = await X.proposeChange(deps(made), { action_id: 'expenses_create', changes: { category: 'cleaning', amount: 120, incurredOn: '2026-12-01', description: 'ZZTEST' } });
  assert.equal(p.ok, true, p.message);
  assert.match(p.body.summary, /amount: none -> RM 1\.20 \(120 sen\)/, 'RM120 sent as 120 is now visible');
  assert.equal(made[0].payload.body.amount, 120, 'what is sent is unchanged');
  const rows = V.inRm('expenses_create', V.changeFields('POST', null, made[0].payload.body));
  assert.equal(rows.find(r => r.field === 'amount').after, 'RM 1.20 (120 sen)');

  const list = await X.listWriteActions(deps([]), { module: 'finance' });
  assert.match(list.body.money, /RM 120 is sent as 12000/);
  assert.deepEqual(list.body.actions.find(a => a.id === 'expenses_create').moneyInSen, ['ownerPartSen', 'amount']);
});

test('ringgit with a decimal is refused before anything is proposed', async () => {
  const made = [];
  const p = await X.proposeChange(deps(made), { action_id: 'expenses_create', changes: { category: 'cleaning', amount: 120.5, incurredOn: '2026-12-01' } });
  assert.equal(p.ok, false);
  assert.match(p.message, /amount is in whole sen/);
  assert.equal(made.length, 0);
});
