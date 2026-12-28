import { describe, expect, test } from 'vitest';
import { groupCount } from './poPickerGroupCount';

describe('groupCount: a project count never promises lines the opened project does not list (walk W3-31)', () => {
  test('closed, or opened with every counted line listed: the count as the server gave it', () => {
    expect(groupCount({ matching: 4, total: 4 }, false, null)).toEqual({ label: '4' });
    expect(groupCount({ matching: 4, total: 4 }, false, 4)).toEqual({ label: '4' });
    expect(groupCount({ matching: 2, total: 5 }, true, null)).toEqual({ label: '2 of 5' });
  });

  test('opened with fewer lines than counted: how many are to order, and why the rest are not listed', () => {
    const c = groupCount({ matching: 4, total: 4 }, false, 1);
    expect(c.label).toBe('1 to order of 4');
    expect(c.why).toContain('4 open lines before the stock check; 3 not listed.');
    expect(c.why).toContain('stock or an open PO covers it');
  });

  test('with a search on, the matching lines are what was counted', () => {
    expect(groupCount({ matching: 3, total: 9 }, true, 2).label).toBe('2 to order of 3');
  });

  test('none listed reads as none to order, never as a bare count', () => {
    expect(groupCount({ matching: 4, total: 4 }, false, 0).label).toBe('0 to order of 4');
  });
});
