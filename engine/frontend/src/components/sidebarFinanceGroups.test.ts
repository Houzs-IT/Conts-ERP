import { describe, expect, it } from 'vitest';
import { ALL_NAV_TABS as NAV_TABS, type NavTab } from './Sidebar';
import { ACCOUNTING_TABS } from '../pages/scm-v2/accounting-tabs';

const flatten = (tabs: readonly NavTab[]): NavTab[] =>
  tabs.flatMap((t) => [t, ...(t.children ? flatten(t.children) : [])]);

const finance = NAV_TABS.find((t) => t.groupId === 'scm-finance');

describe('the Finance sidebar', () => {
  it('is To do, then seven groups, in the order the money moves', () => {
    expect(finance).toBeDefined();
    expect((finance?.children ?? []).map((g) => g.label)).toEqual([
      'To do', 'Money in', 'Money out', 'Bank & cards', 'Books', 'Reports', 'Forecasting', 'Setup',
    ]);
    const [todo, ...groups] = finance?.children ?? [];
    expect(todo).toMatchObject({ to: '/scm/finance', end: true, badge: 'finance-todo' });
    for (const g of groups) {
      expect(g.children?.length ?? 0, `${g.label} has entries`).toBeGreaterThan(0);
      expect(g.groupId, `${g.label} remembers its open state`).toBeTruthy();
      expect(g.to, `${g.label} is a group header, not a link`).toBeUndefined();
    }
  });

  it('keeps every destination the flat list had', () => {
    const tos = flatten(finance?.children ?? []).map((t) => t.to).filter((t): t is string => typeof t === 'string');
    for (const to of [
      '/scm/daily-bank', '/scm/merchant-recon', '/scm/official-receipts', '/scm/bank-recon',
      '/scm/settlement-setup', '/scm/chart-of-accounts', '/scm/other-debtors', '/scm/ap-invoices',
      '/scm/receipts', '/scm/payment-vouchers', '/scm/outstanding', '/scm/unbilled-deliveries',
      '/scm/currencies', '/reports/fair-report',
      '/scm/credit-notes', '/scm/deposit-invoices', '/scm/forecast', '/scm/finance-dashboard',
    ]) expect(tos, `${to} is still reachable`).toContain(to);
    for (const tab of ['je', 'gl', 'tb', 'close', 'check', 'pnl', 'bs', 'rp', 'ar', 'ap', 'corrections', 'collection', 'charges', 'groups', 'performance']) {
      expect(tos, `tab ${tab} is deep-linked`).toContain(`/scm/accounting?tab=${tab}`);
    }
    expect(new Set(tos).size, 'no destination twice').toBe(tos.length);
  });

  it('deep-links only tabs the Accounting page knows', () => {
    const deep = flatten(finance?.children ?? [])
      .map((t) => t.to)
      .filter((t): t is string => typeof t === 'string' && t.startsWith('/scm/accounting?tab='));
    expect(deep.length).toBeGreaterThan(0);
    for (const to of deep) {
      const tab = new URLSearchParams(to.split('?')[1]).get('tab') ?? '';
      expect(ACCOUNTING_TABS as readonly string[], `${to} names a real tab`).toContain(tab);
    }
  });

  it('puts the reports together, the Corrections report among them', () => {
    const reports = finance?.children?.find((g) => g.label === 'Reports');
    const labels = (reports?.children ?? []).map((t) => t.label);
    expect(labels).toEqual(expect.arrayContaining(['P&L', 'Balance sheet', 'Cash flow', 'AR aging', 'AP aging', 'Corrections', 'Sales report']));
  });
});
