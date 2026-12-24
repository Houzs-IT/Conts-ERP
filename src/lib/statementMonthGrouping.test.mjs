// node --test src/lib/statementMonthGrouping.test.mjs. The statement engine works a month out for every unit
// (functions/_lib/ownerStatement.ts computeMonth). Each unit takes only its own stays and costs, looked up once per
// month and not by reading every row again for each unit. The figures must be the same to the sen either way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const S = await import('../../functions/_lib/ownerStatement.ts');

const settings = { defaultFeePct: 25, miscMonthly: 10000 };
const id = n => `ZZTEST-U${String(n).padStart(3, '0')}`;
// Two units to an owner, so an owner's adjustments have more than one unit to go to.
const unit = (n, o = {}) => ({
  id: id(n), owner_id: `ZZTEST-O${Math.floor(n / 2)}`, owner_name: 'ZZTEST Owner', unit_number: `T-${n}`, unit_code: null, property_name: 'ZZTEST Tower', address: null,
  package: null, term: null, split_kind: null, split_value: null, unit_misc: 0, contract_id: `ZZTEST-C${n}`, model: 'management',
  management_fee_pct: 20, grr_amount: 0, starts_on: '2026-01-01', ends_on: null, minimum_guarantee: 0,
  guarantee_starts_on: null, guarantee_ends_on: null, contract_misc: n % 2, revenue_model: 'management', ...o,
});
const stay = (key, n, check_in, check_out, amount, o = {}) => ({
  id: `ZZTEST-R${key}`, unit_id: id(n), check_in, check_out, collected_revenue: amount, host_payout: amount,
  channel: 'airbnb', external_ref: `ZZTEST${key}`, guest_name: 'ZZTEST Guest', ...o,
});
const COSTS = [['cleaning', 'Basic clean'], ['electricity', 'TNB'], ['utilities', 'Indah Water'], ['maintenance', 'Repair'], ['cleaning', 'Deep clean']];
const cost = (key, n, k, amount, incurred_on, o = {}) => ({
  id: `ZZTEST-E${key}`, unit_id: id(n), category: COSTS[k][0], description: COSTS[k][1], amount, incurred_on, reference: null, task_kind: null, ...o,
});
const adjustment = (key, n, amount, occurred_on, o = {}) => ({
  id: `ZZTEST-A${key}`, owner_id: `ZZTEST-O${Math.floor(n / 2)}`, unit_id: id(n), kind: 'credit', amount, description: `O2: ZZTEST ${key}`,
  occurred_on, reference: null, state: 'open', statement_id: null, ...o,
});

const UNITS = 44, EMPTY = 43;
/** 44 units of every contract model, their rows mixed together as one load brings them. ZZTEST-U043 has no row at all. */
function fixture() {
  const special = {
    4: { revenue_model: 'grr', model: 'grr', grr_amount: 250000 },
    5: { revenue_model: 'long_term', grr_amount: 180000, tenant_name: 'ZZTEST Tenant', management_fee_pct: 10 },
    6: { revenue_model: 'master_lease', grr_amount: 150000 },
    8: { rent_collected_by: 'company', tenant_pays: 'electricity', grr_amount: 210000 },
    9: { rent_collected_by: 'owner', grr_amount: 190000 },
    10: { revenue_model: 'management_guarantee', minimum_guarantee: 400000 },
    12: { revenue_model: 'management_yearly_guarantee', minimum_guarantee_annual: 6000000, grr_last_total: 100000 },
    14: { contract_id: null, model: null, revenue_model: null },
    16: { starts_on: '2026-11-01', history: [{ id: 'ZZTEST-H16', unit_id: id(16), revenue_model: 'management', model: 'management', management_fee_pct: 30, grr_amount: 0,
      starts_on: '2026-01-01', ends_on: '2026-10-31', minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, misc_charges: 1, tenant_name: null, agent_fee_pct: null }] },
  };
  const units = Array.from({ length: UNITS }, (_, n) => unit(n, special[n]));
  const stays = [], costs = [], ownerStays = [];
  for (let k = 0; k < 5; k++) for (let n = UNITS - 1; n >= 0; n--) {
    if (n === EMPTY) continue;
    // k 0 and 1 start on the same day, so their order on the statement is the order they were loaded in. k 2 runs over
    // the month end, k 3 is paid in two pieces, k 4 has no money on it.
    const money = 30011 + n * 137 + k * 1013;
    stays.push([
      () => stay(`${n}-0`, n, '2026-10-05', '2026-10-08', money),
      () => stay(`${n}-1`, n, '2026-10-05', '2026-10-07', money),
      () => stay(`${n}-2`, n, '2026-10-28', '2026-11-04', money),
      () => stay(`${n}-3`, n, '2026-10-12', '2026-11-20', 0, { parts: [{ check_in: '2026-10-12', check_out: '2026-11-12', amount: money }, { check_in: '2026-11-12', check_out: '2026-11-20', amount: 7001 }] }),
      () => stay(`${n}-4`, n, '2026-11-21', '2026-11-24', 0),
    ][k]());
    costs.push(cost(`${n}-${k}a`, n, k, 1500 + n * 11 + k, '2026-10-15'), cost(`${n}-${k}b`, n, k, 1700 + n * 13 + k, `2026-11-${20 - k}`));
  }
  // A late bill: October's, deducted in November.
  costs.push(cost('late', 2, 3, 8800, '2026-10-30', { deduct_month: '2026-11', rolled: true }));
  // A guest who moved from unit 1 to unit 2 inside November, and one who moved from 20 to 21 over the month end.
  const move = (r, moved_on, from, to) => ({ reservation_id: r, moved_on, from_unit_id: id(from), to_unit_id: id(to), from_property: 'ZZTEST Tower', from_number: `T-${from}`, to_property: 'ZZTEST Tower', to_number: `T-${to}` });
  stays.splice(7, 0, ...S.splitMovedStay(stay('m1', 1, '2026-11-06', '2026-11-18', 194304), move('ZZTEST-Rm1', '2026-11-10', 1, 2)));
  stays.splice(90, 0, ...S.splitMovedStay(stay('m2', 20, '2026-10-29', '2026-11-05', 152437), move('ZZTEST-Rm2', '2026-10-31', 20, 21)));
  for (const n of [1, 3, 7]) ownerStays.push({ unit_id: id(n), check_in: '2026-10-20', check_out: '2026-10-23' });
  const adjustments = [
    adjustment('credit', 0, 5000, '2026-11-03'), adjustment('charge', 1, -2500, '2026-10-09'), adjustment('no-unit', 6, 3300, '2026-11-11', { unit_id: null }),
    adjustment('elsewhere', 11, 900, '2026-11-12'), adjustment('locked', 22, 4400, '2026-11-13'), adjustment('after-lock', 22, 1200, '2026-11-14'),
  ];
  // Locks of November: unit 21's income (a moved stay in it), unit 8's and 24's, every cost category and misc of unit
  // 26, one cost kept under another category for unit 27, and the O2 of unit 22.
  const nov = n => `${id(n)}|2026-11`, unitStays = n => S.freezeIncome(id(n), '2026-11', stays, S.termsFor(units[n], 25));
  const frozen = new Map([21, 8, 24].map(n => {
    const f = unitStays(n);
    return [nov(n), { ...f, lockId: `ZZTEST-L${n}`, stays: f.stays.map(s => ({ ...s, host_payout: s.host_payout + 555 })) }];
  }));
  const deductions = new Map([
    [nov(26), { cleaning: { lockId: 'ZZTEST-L26c', costs: [cost('26-0b', 26, 0, 9100, '2026-11-20')] }, utilities: { lockId: 'ZZTEST-L26u', costs: [] },
      additional: { lockId: 'ZZTEST-L26a', costs: [cost('26-3b', 26, 3, 9300, '2026-11-17')] }, misc: { lockId: 'ZZTEST-L26m', misc: { amount: 4321, exact: 4321.4, occupancy: 0.43 } } }],
    [nov(27), { additional: { lockId: 'ZZTEST-L27', costs: [cost('27-0b', 27, 3, 2222, '2026-11-20')] } }],
  ]);
  const o2 = new Map([[nov(22), { lockId: 'ZZTEST-L22', adjustments: [adjustments[4]] }]]);
  return { units, stays, costs, adjustments, frozen, deductions, o2, keptElsewhere: new Set(['ZZTEST-Aelsewhere']), ownerStays };
}

// Worked out by the engine as it was before the rows were grouped (origin/main 68a81beb0), never by the grouped code.
const EXPECTED = {
  '2026-10 dated': '5e3097ba2cbc4fc91ccf85665887c9eb2be981f7333d4c6ab1791af0da7ff5bd', '2026-10 open': '5e3097ba2cbc4fc91ccf85665887c9eb2be981f7333d4c6ab1791af0da7ff5bd', '2026-11 dated': '87cce5ccaade488e78ff0df38b602546ba4d02a9a6816d4a8c8833ec60feb7f1', '2026-11 open': '4b4f510183f49eed1ca2244629a14d38af9c885e70a65a01fe61018474e3709c',
};

test('every figure, line and order of a month is what it was before the rows were grouped', () => {
  const inputs = fixture(), got = {}, months = {};
  for (const key of Object.keys(EXPECTED)) {
    const [month, mode] = key.split(' ');
    months[key] = S.computeMonth(month, inputs, settings, mode);
    got[key] = createHash('sha256').update(JSON.stringify(months[key])).digest('hex');
  }
  // The inputs reach the paths they are here for.
  const nov = new Map(months['2026-11 open'].map(m => [m.unitId, m])), of = n => nov.get(id(n));
  assert.equal(nov.size, UNITS);
  assert.deepEqual([of(1), of(2), of(20), of(21)].map(m => m.stayIncome.filter(s => s.moved).length), [1, 1, 0, 1]);
  assert.deepEqual([of(EMPTY).nights, of(EMPTY).deductions, of(EMPTY).lines.length], [0, 0, 0]);
  assert.ok(of(8).managed.bookedNights > 0 && of(8).managed.leftOff.length > 0);
  assert.equal(of(26).miscCharge.amount, 4321);
  assert.deepEqual(of(27).stageCosts.additional.map(c => c.amount), [2222]);
  assert.deepEqual(of(22).adjustmentIds, ['ZZTEST-Alocked']);
  assert.deepEqual(of(11).adjustmentIds, []);
  assert.deepEqual(got, EXPECTED);
});

test('twice the units reads about twice the rows, not four times', () => {
  // How many times computeMonth asks a stay or a cost which unit it is of, with three of each to a unit.
  const reads = count => {
    let n = 0;
    const counted = row => { const of = row.unit_id; return Object.defineProperty(row, 'unit_id', { enumerable: true, get() { n++; return of; } }); };
    const units = Array.from({ length: count }, (_, i) => unit(i)), stays = [], costs = [];
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
      stays.push(counted(stay(`${i}-${k}`, i, `2026-11-0${k * 3 + 1}`, `2026-11-0${k * 3 + 3}`, 20000)));
      costs.push(counted(cost(`${i}-${k}`, i, k, 1000, '2026-11-15')));
    }
    assert.equal(S.computeMonth('2026-11', { units, stays, costs, adjustments: [] }, settings, 'dated').length, count);
    return n;
  };
  const at100 = reads(100), at200 = reads(200);
  assert.ok(at200 < 3 * at100, `unit_id reads: ${at100} for 100 units, ${at200} for 200 units (${(at200 / at100).toFixed(2)} times)`);
});
