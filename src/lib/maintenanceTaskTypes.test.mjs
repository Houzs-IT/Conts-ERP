// node --test src/lib/maintenanceTaskTypes.test.mjs. The maintenance job list (src/lib/maintenanceTaskTypes.ts, migration
// 0459; chew's task flow, 9 Dec 2026): each kind of job with the Maintenance department's charge and the technician's pay,
// dated, both counted on the day the technician finishes ("技术员完成那天"); the first prices start 1 Nov 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  TASK_CATEGORIES, TASK_CATEGORY_LABEL, TASK_FLAGS, FIRST_PRICE_FROM, priceOn, nextPrice, defaultPriceFrom, flagSummary, checkTaskType, checkTaskPrice,
} = await import('./maintenanceTaskTypes.ts');

const p = (effectiveFrom, deptCharge, techPay) => ({ effectiveFrom, deptCharge, techPay });

test('the four categories of the spec, in its order and words', () => {
  assert.deepEqual([...TASK_CATEGORIES], ['keys', 'check', 'delivery', 'other']);
  assert.deepEqual(TASK_CATEGORIES.map(c => TASK_CATEGORY_LABEL[c]), ['Keys & access', 'Check', 'Delivery', 'Other']);
});

test('a job takes the prices dated on or before its day: the latest of them', () => {
  const prices = [p('2027-01-01', 6000, 3500), p('2026-11-01', 5000, 3000)];
  assert.equal(priceOn(prices, '2026-10-31'), null, 'nothing before the first price');
  assert.deepEqual(priceOn(prices, '2026-11-01'), prices[1], 'in force from its own date');
  assert.deepEqual(priceOn(prices, '2026-12-31'), prices[1]);
  assert.deepEqual(priceOn(prices, '2027-01-01'), prices[0], 'a change applies from its date');
  assert.deepEqual(priceOn([...prices].reverse(), '2027-03-15'), prices[0], 'whatever order the prices come in');
  assert.equal(priceOn([], '2026-12-09'), null);
});

test('the next change is the earliest dated after the day', () => {
  const prices = [p('2027-02-01', 7000, null), p('2027-01-01', 6000, 3500), p('2026-11-01', 5000, 3000)];
  assert.deepEqual(nextPrice(prices, '2026-12-09'), prices[1]);
  assert.deepEqual(nextPrice(prices, '2027-01-01'), prices[0], 'a price in force today is not the next one');
  assert.equal(nextPrice(prices, '2027-02-01'), null);
});

test('the first prices start on 1 Nov 2026; a change starts today unless another date is picked', () => {
  assert.equal(FIRST_PRICE_FROM, '2026-11-01');
  assert.equal(defaultPriceFrom([], '2026-12-09'), '2026-11-01');
  assert.equal(defaultPriceFrom([p('2026-11-01', 5000, 3000)], '2026-12-09'), '2026-12-09');
});

test('the line under a job says what it asks for, in the list order', () => {
  assert.equal(flagSummary({}), '');
  assert.equal(flagSummary({ needsCheckTarget: true, asksOutsource: true }), 'Done or Need outsource · what to check');
  assert.equal(flagSummary({ directOutsource: true }), 'straight to a contractor');
  assert.equal(flagSummary({ withHelper: true }), 'helper splits the pay');
});

test('adding a job needs a category and a name; the switches default to off', () => {
  const { value, errors } = checkTaskType({ category: 'delivery', name: '  Big   item  + helper ', withHelper: true }, true);
  assert.deepEqual(errors, {});
  assert.equal(value.name, 'Big item + helper', 'spaces tidied');
  assert.equal(value.category, 'delivery');
  assert.deepEqual(TASK_FLAGS.map(f => value[f]), [false, false, false, false, true]);
  assert.deepEqual(Object.keys(checkTaskType({}, true).errors).sort(), ['category', 'name']);
  assert.equal(checkTaskType({ category: 'repairs', name: 'X' }, true).errors.category, 'Pick a category.');
  assert.match(checkTaskType({ category: 'other', name: 'x'.repeat(81) }, true).errors.name, /80 characters/);
  assert.equal(checkTaskType({ category: 'other', name: 'X', asksOutsource: 'yes' }, true).errors.asksOutsource, 'Send true or false.');
});

test('an edit checks only what it sends', () => {
  const { value, errors } = checkTaskType({ active: false }, false);
  assert.deepEqual(errors, {});
  assert.deepEqual(value, { active: false });
  assert.deepEqual(checkTaskType({ sortOrder: 15 }, false).value, { sortOrder: 15 });
  assert.equal(checkTaskType({ sortOrder: 1.5 }, false).errors.sortOrder, 'Enter a whole number.');
  assert.equal(checkTaskType({ name: '   ' }, false).errors.name, "Enter the job's name.");
});

test('a job sent straight to a contractor cannot also ask Need outsource or take a helper', () => {
  const both = checkTaskType({ category: 'other', name: 'Pest control', directOutsource: true, asksOutsource: true }, true);
  assert.match(both.errors.asksOutsource, /straight to a contractor/);
  // Turning it on for a kind that already asks Need outsource: the error sits on the switch just turned on.
  const onExisting = checkTaskType({ directOutsource: true }, false, { asksOutsource: true, withHelper: false, directOutsource: false });
  assert.match(onExisting.errors.directOutsource, /no technician/);
  // Turning both off with it is fine.
  assert.deepEqual(checkTaskType({ directOutsource: true, asksOutsource: false }, false, { asksOutsource: true }).errors, {});
  // A helper on a kind already sent straight to a contractor.
  assert.match(checkTaskType({ withHelper: true }, false, { directOutsource: true }).errors.withHelper, /straight to a contractor/);
});

test('a dated price: a real date, amounts in whole sen, at least one of the two', () => {
  assert.deepEqual(checkTaskPrice({ effectiveFrom: '2026-11-01', deptCharge: 5000, techPay: 3000 }), { value: p('2026-11-01', 5000, 3000), errors: {} });
  assert.deepEqual(checkTaskPrice({ effectiveFrom: '2026-11-01', deptCharge: null, techPay: 2000 }).value, p('2026-11-01', null, 2000), 'the charge not known yet');
  assert.deepEqual(checkTaskPrice({ effectiveFrom: '2026-11-01', techPay: 0 }).value, p('2026-11-01', null, 0), 'RM 0.00 is a price');
  assert.match(checkTaskPrice({ effectiveFrom: '2026-11-01', deptCharge: null, techPay: null }).errors.deptCharge, /or both/);
  assert.equal(checkTaskPrice({ effectiveFrom: '2026-02-30', deptCharge: 100 }).errors.effectiveFrom, 'Pick the date the price starts.');
  assert.equal(checkTaskPrice({ effectiveFrom: '1 Nov 2026', deptCharge: 100 }).errors.effectiveFrom, 'Pick the date the price starts.');
  assert.equal(checkTaskPrice({ effectiveFrom: '2026-11-01', deptCharge: -100 }).errors.deptCharge, 'Enter RM 0.00 or more.');
  assert.equal(checkTaskPrice({ effectiveFrom: '2026-11-01', techPay: 12.5 }).errors.techPay, 'Enter RM 0.00 or more.');
  assert.equal(checkTaskPrice(null).value, null);
});
