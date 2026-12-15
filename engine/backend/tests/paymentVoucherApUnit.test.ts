/* An AP payment may name the unit it pays for instead of a project (3 Dec 2026). Pinned: a unit on a voucher paying
   bills that belong to a project, or to several, is refused; a unit on bills with no project, or on a prepay, is not. */
import { describe, expect, test } from 'vitest';
import { unitOnProjectBills } from '../src/scm/routes/payment-vouchers';

const withUnit = [{ unit_id: 'u-1' }];

describe('unitOnProjectBills', () => {
  test('bills with no project: the unit stands', () => {
    expect(unitOnProjectBills(withUnit, true, null, false)).toBeNull();
  });
  test('a prepay with no bills: the unit stands', () => {
    expect(unitOnProjectBills(withUnit, false, 7, false)).toBeNull();
  });
  test('no unit named: nothing to refuse', () => {
    expect(unitOnProjectBills([{ unit_id: null }], true, 7, false)).toBeNull();
  });
  test('bills of one project: refused', () => {
    expect(unitOnProjectBills(withUnit, true, 7, false)).toMatchObject({ error: 'unit_and_project' });
  });
  test('bills of several projects: refused', () => {
    expect(unitOnProjectBills(withUnit, true, null, true)).toMatchObject({ error: 'unit_and_project' });
  });
});
