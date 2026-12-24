export const ACCOUNTING_TAB_TITLES = {
  coa: 'Chart of Accounts',
  groups: 'Item Groups',
  je: 'Journal Entries',
  gl: 'General Ledger',
  tb: 'Trial Balance',
  close: 'Month-end',
  pnl: 'P&L',
  bs: 'Balance Sheet',
  rp: 'Cash Flow',
  ar: 'AR Aging',
  ap: 'AP Aging',
  check: 'Self-check',
  corrections: 'Corrections',
  collection: 'Collection',
  charges: 'Merchant charges',
  performance: 'Performance P&L',
} as const;

export type AccountingTab = keyof typeof ACCOUNTING_TAB_TITLES;

export const ACCOUNTING_TABS = Object.keys(ACCOUNTING_TAB_TITLES) as readonly AccountingTab[];

export const accountingTabFromSearch = (raw: string | null | undefined): AccountingTab | null =>
  (ACCOUNTING_TABS as readonly string[]).includes(raw ?? '') ? (raw as AccountingTab) : null;
