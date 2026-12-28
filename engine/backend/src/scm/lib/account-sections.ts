export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';

export type AccountSection = { section: string; type: AccountType };

export const ACCOUNT_SECTIONS: ReadonlyArray<AccountSection> = [
  { section: 'CAPITAL', type: 'EQUITY' },
  { section: 'RETAINED EARNING', type: 'EQUITY' },
  { section: 'FIXED ASSETS', type: 'ASSET' },
  { section: 'OTHER ASSETS', type: 'ASSET' },
  { section: 'CURRENT ASSETS', type: 'ASSET' },
  { section: 'CURRENT LIABILITIES', type: 'LIABILITY' },
  { section: 'LONG TERM LIABILITIES', type: 'LIABILITY' },
  { section: 'OTHER LIABILITIES', type: 'LIABILITY' },
  { section: 'SALES', type: 'INCOME' },
  { section: 'SALES ADJUSTMENTS', type: 'INCOME' },
  { section: 'COST OF GOODS SOLD', type: 'EXPENSE' },
  { section: 'OTHER INCOMES', type: 'INCOME' },
  { section: 'EXTRA-ORDINARY INCOME', type: 'INCOME' },
  { section: 'EXPENSES', type: 'EXPENSE' },
  { section: 'TAXATION', type: 'EXPENSE' },
  { section: 'APPROPRIATION A/C', type: 'EQUITY' },
];

const byName = new Map(ACCOUNT_SECTIONS.map((s) => [s.section, s.type]));

export const isAccountSection = (s: unknown): s is string =>
  typeof s === 'string' && byName.has(s);

export const sectionType = (section: string): AccountType | undefined => byName.get(section);

export function defaultSectionFor(type: string, code: string): string {
  const c = String(code);
  switch (type) {
    case 'EQUITY':
      return c < '150' ? 'CAPITAL' : 'RETAINED EARNING';
    case 'ASSET':
      if (c >= '200' && c < '210') return 'FIXED ASSETS';
      if (c >= '210' && c < '300') return 'OTHER ASSETS';
      return 'CURRENT ASSETS';
    case 'LIABILITY':
      if (c >= '460' && c < '470') return 'LONG TERM LIABILITIES';
      if (c >= '470') return 'OTHER LIABILITIES';
      return 'CURRENT LIABILITIES';
    case 'INCOME':
      if (c < '510') return 'SALES';
      if (c < '530') return 'SALES ADJUSTMENTS';
      if (c >= '800' && c < '900') return 'EXTRA-ORDINARY INCOME';
      return 'OTHER INCOMES';
    default:
      if (c < '700') return 'COST OF GOODS SOLD';
      if (c >= '950' && c < '960') return 'TAXATION';
      return 'EXPENSES';
  }
}
