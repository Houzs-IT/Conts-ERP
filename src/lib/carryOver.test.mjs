// node --test src/lib/carryOver.test.mjs. No unit on a final owner statement is paid less than nothing (chew, 22 Dec 2026):
// what it is short comes off the same owner's other units, then the next month.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  settleShort, planCarry, isO2Line, isCarryLine, carryRef, isCarryRef, carriedText, carriedFromText, otherUnitText,
} from './carryOver.ts';

const unit = (unitId, pay, lends = true) => ({ unitId, pay, lends });
/** Each unit's pay once the moves are made. */
const after = units => {
  const moves = settleShort(units);
  return Object.fromEntries(units.map(u => [u.unitId, u.pay
    + moves.filter(m => m.unitId === u.unitId).reduce((n, m) => n + m.amount, 0) - moves.filter(m => m.from === u.unitId).reduce((n, m) => n + m.amount, 0)]));
};

test('a unit that is short alone: all of it goes to a later month', () => {
  assert.deepEqual(settleShort([unit('a', -18300)]), [{ unitId: 'a', amount: 18300, from: null }]);
  assert.deepEqual(settleShort([unit('a', 0), unit('b', 52000)]), []);
});

test("the owner's other unit bears it when it can, and the rest is carried when it cannot", () => {
  assert.deepEqual(settleShort([unit('a', -18300), unit('b', 90000)]), [{ unitId: 'a', amount: 18300, from: 'b' }]);
  assert.deepEqual(settleShort([unit('b', 10000), unit('a', -18300)]), [{ unitId: 'a', amount: 10000, from: 'b' }, { unitId: 'a', amount: 8300, from: null }]);
});

test('the one paid the most bears it first, whatever order the units come in', () => {
  const units = [unit('a', -30000), unit('b', 20000), unit('c', 25000), unit('d', -1000), unit('e', 0)];
  const moves = settleShort(units);
  assert.deepEqual(moves, [{ unitId: 'a', amount: 25000, from: 'c' }, { unitId: 'a', amount: 5000, from: 'b' }, { unitId: 'd', amount: 1000, from: 'b' }]);
  assert.deepEqual(settleShort([...units].reverse()), moves);
  assert.deepEqual(after(units), { a: 0, b: 14000, c: 0, d: 0, e: 0 });
});

test('a unit whose rent is not on the statement (rent to rent) bears nothing for another', () => {
  assert.deepEqual(settleShort([unit('a', -500), unit('rtr', 400000, false)]), [{ unitId: 'a', amount: 500, from: null }]);
});

test("nobody ends below zero, and the owner is paid what the units come to together", () => {
  const units = [unit('a', -4210), unit('b', 3300), unit('c', -99), unit('d', 1200)];
  assert.deepEqual(after(units), { a: 0, b: 0, c: 0, d: 191 }); // -4,210 + 3,300 - 99 + 1,200
});

test('made final: the shortfall is written once', () => {
  assert.deepEqual(planCarry(18300, []), { remove: [], amount: -18300 });
  assert.deepEqual(planCarry(18300, [{ id: 'x', amount: -18300, movable: true }]), { remove: [], amount: 0 });
  assert.deepEqual(planCarry(18300, [{ id: 'x', amount: -18300, movable: false }]), { remove: [], amount: 0 });
  assert.deepEqual(planCarry(0, []), { remove: [], amount: 0 });
});

test('made final again: it follows, by what no final statement has taken yet', () => {
  assert.deepEqual(planCarry(9000, [{ id: 'x', amount: -18300, movable: true }]), { remove: ['x'], amount: -9000 });
  assert.deepEqual(planCarry(0, [{ id: 'x', amount: -18300, movable: true }]), { remove: ['x'], amount: 0 });
  // January took it: less is short now, so the owner gets the difference back; more, and the rest is charged.
  assert.deepEqual(planCarry(9000, [{ id: 'x', amount: -18300, movable: false }]), { remove: [], amount: 9300 });
  assert.deepEqual(planCarry(20000, [{ id: 'x', amount: -18300, movable: false }, { id: 'y', amount: -1000, movable: true }]), { remove: ['y'], amount: -1700 });
});

test('the lines are under O2, and their words say where the money went', () => {
  const line = (category, type = 'adjustment') => ({ type, category });
  assert.deepEqual(['owner_credit', 'owner_charge', 'carried', 'other_unit', 'guarantee_top_up', 'fixed_rent', null].map(c => isO2Line(line(c))), [true, true, true, true, false, false, false]);
  assert.deepEqual(['owner_credit', 'carried', 'other_unit'].map(c => isCarryLine(line(c))), [false, true, true]);
  assert.equal(isO2Line(line('carried', 'expense')), false);
  assert.equal(carriedText(null), 'Balance carried to the next month');
  assert.equal(carriedText('December 2026'), 'Balance carried to December 2026');
  assert.equal(carriedFromText('November 2026'), 'Balance carried from November 2026');
  assert.equal(otherUnitText('MAPLE A-02', 'short'), 'Deducted from MAPLE A-02 instead');
  assert.equal(otherUnitText('MAPLE A-01', 'pays'), 'Deducted for MAPLE A-01');
});

test('a carried charge is known by its reference', () => {
  assert.equal(carryRef('2026-11', 'u-1'), 'carry:2026-11:u-1');
  assert.ok(isCarryRef(carryRef('2026-11', 'u-1')));
  assert.ok(![null, undefined, '', 'stage-lock:x', 'INV-9'].some(isCarryRef));
});
