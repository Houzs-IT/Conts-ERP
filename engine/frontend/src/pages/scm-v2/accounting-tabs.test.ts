import { describe, expect, it } from 'vitest';
import { ACCOUNTING_TABS, ACCOUNTING_TAB_TITLES, accountingTabFromSearch } from './accounting-tabs';

describe('the Accounting tab named in the URL', () => {
  it('is accepted when the page knows it', () => {
    for (const t of ACCOUNTING_TABS) expect(accountingTabFromSearch(t)).toBe(t);
    for (const t of ACCOUNTING_TABS) expect(ACCOUNTING_TAB_TITLES[t].length).toBeGreaterThan(0);
  });

  it('falls back on a name the page does not know, or none', () => {
    expect(accountingTabFromSearch('nope')).toBeNull();
    expect(accountingTabFromSearch('')).toBeNull();
    expect(accountingTabFromSearch(null)).toBeNull();
    expect(accountingTabFromSearch(undefined)).toBeNull();
    expect(accountingTabFromSearch('PNL')).toBeNull();
  });
});
