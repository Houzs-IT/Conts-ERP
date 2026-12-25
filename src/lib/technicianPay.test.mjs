// node --test src/lib/technicianPay.test.mjs. Technician pay (src/lib/technicianPay.ts; stage 6 of chew's task flow,
// 9-10 Dec 2026): a job pays its kind's technician pay on the day it was finished, a helper job is split in two, and the
// problems a technician hands to the office pay one Check item per unit per day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { payLines, payTotals, splitPay } = await import('./technicianPay.ts');

const price = (effectiveFrom, techPay, deptCharge = null) => ({ effectiveFrom, techPay, deptCharge });
const passKey = { id: 'k-pass', name: 'Pass key', prices: [price('2026-11-01', 1000)] };
const bigItem = { id: 'k-big', name: 'Big item + helper', prices: [price('2026-11-01', 3001)] };
const checkItem = { id: 'k-check', name: 'Check item', prices: [price('2026-11-01', 1500), price('2026-12-15', 2000)] };
const deep = { id: 'k-deep', name: 'Deep clean aircon', prices: [price('2026-12-01', null, 5000)] };
const kinds = new Map([passKey, bigItem, checkItem, deep].map(k => [k.id, k]));
const job = (id, day, more = {}) => ({ id, day, title: `Job ${id}`, technicianId: 'irfan', helperId: null, kindId: null,
  unitId: 'u1', unitNumber: 'B-33-02', propertyName: 'CONTINEW', outsourced: 0, ...more });
const handOver = (id, day, more = {}) => ({ id, day, title: `Problem ${id}`, technicianId: 'zul', unitId: 'u1', buildingId: 'b1',
  unitNumber: 'B-33-02', propertyName: 'CONTINEW', ...more });

test('splitPay gives the odd sen to the first, so the shares add up', () => {
  assert.deepEqual(splitPay(3001, 2), [1501, 1500]);
  assert.deepEqual(splitPay(3000, 2), [1500, 1500]);
  assert.deepEqual(splitPay(1000, 3), [334, 333, 333]);
  assert.deepEqual(splitPay(999, 1), [999]);
});

test('a job pays its kind on the finish day; a helper job is split; no kind and no price are counted, not guessed', () => {
  const lines = payLines([
    job('p1', '2026-11-03', { kindId: 'k-pass' }),
    job('b1', '2026-11-05', { kindId: 'k-big', helperId: 'zul' }),
    job('n1', '2026-11-06'),
    job('d1', '2026-12-02', { kindId: 'k-deep' }),
    job('x1', '2026-11-07', { technicianId: null }),
  ], [], kinds, checkItem);
  const by = Object.fromEntries(lines.map(l => [l.key, l]));
  assert.equal(by['job:p1:irfan'].pay, 1000);
  assert.equal(by['job:p1:irfan'].status, 'paid');
  assert.equal(by['job:b1:irfan'].pay, 1501);
  assert.equal(by['job:b1:irfan'].splitWith, 'zul');
  assert.equal(by['job:b1:irfan'].helped, false);
  assert.equal(by['job:b1:zul'].pay, 1500);
  assert.equal(by['job:b1:zul'].helped, true);
  assert.equal(by['job:n1:irfan'].status, 'no_kind');
  assert.equal(by['job:n1:irfan'].pay, null);
  // The kind has a department charge but no technician pay that day.
  assert.equal(by['job:d1:irfan'].status, 'no_price');
  assert.equal(by['job:d1:irfan'].kindName, 'Deep clean aircon');
  assert.equal(lines.length, 5, 'a job nobody finished pays no one');
});

test('a job before the first price is not priced', () => {
  const [line] = payLines([job('early', '2026-10-30', { kindId: 'k-pass' })], [], kinds, checkItem);
  assert.equal(line.status, 'no_price');
});

test('hand-overs pay one Check per technician, unit and day, at the price of that day', () => {
  const lines = payLines([job('p2', '2026-12-10', { kindId: 'k-pass', technicianId: 'zul' })], [
    handOver('h1', '2026-12-10'), handOver('h2', '2026-12-10'), handOver('h3', '2026-12-10'),
    handOver('h4', '2026-12-10', { unitId: 'u2', unitNumber: 'B-32-02' }),
    handOver('h5', '2026-12-16'),
    handOver('h6', '2026-12-10', { technicianId: 'irfan' }),
    handOver('h7', '2026-12-10', { technicianId: null }),
  ], kinds, checkItem);
  const checks = lines.filter(l => l.type === 'check');
  assert.equal(checks.length, 4);
  const first = checks.find(l => l.issueId === 'h1');
  assert.deepEqual(first.issueIds, ['h1', 'h2', 'h3']);
  assert.equal(first.problems, 3);
  assert.equal(first.pay, 1500);
  assert.equal(first.kindName, 'Check item');
  assert.equal(checks.find(l => l.issueId === 'h5').pay, 2000, 'the price in force that day');
  assert.ok(lines.some(l => l.key === 'job:p2:zul'), 'on top of his other job at that unit that day');
  const totals = Object.fromEntries(payTotals(lines).map(t => [t.technicianId, t]));
  assert.deepEqual(totals.zul, { technicianId: 'zul', jobs: 1, checks: 3, pay: 1000 + 1500 + 1500 + 2000, noPrice: 0, noKind: 0 });
  assert.deepEqual(totals.irfan, { technicianId: 'irfan', jobs: 0, checks: 1, pay: 1500, noPrice: 0, noKind: 0 });
});

test('a hand-over with no unit is grouped by its building, and with no Check item kind it is not priced', () => {
  const lines = payLines([], [
    handOver('b1', '2026-12-11', { unitId: null, unitNumber: null }),
    handOver('b2', '2026-12-11', { unitId: null, unitNumber: null }),
    handOver('b3', '2026-12-11', { unitId: null, unitNumber: null, buildingId: 'b2' }),
  ], kinds, null);
  assert.equal(lines.length, 2);
  assert.ok(lines.every(l => l.status === 'no_kind' && l.pay == null));
});

test('totals count what is not known', () => {
  const totals = payTotals(payLines([job('a', '2026-11-03'), job('b', '2026-12-02', { kindId: 'k-deep' }), job('c', '2026-11-03', { kindId: 'k-pass' })], [], kinds, checkItem));
  assert.deepEqual(totals, [{ technicianId: 'irfan', jobs: 3, checks: 0, pay: 1000, noPrice: 1, noKind: 1 }]);
});
