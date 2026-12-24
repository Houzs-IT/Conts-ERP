import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { leafAccounts, postableAccounts, type Account } from '../lib/accounting-queries';
import { AccountSelect } from './AccountSelect';

const acct = (over: Partial<Account> & Pick<Account, 'account_code' | 'account_name'>): Account => ({
  account_type: 'ASSET', parent_code: null, is_active: true, acc_money: false, ...over,
});

describe('AccountSelect — headers and control accounts never appear', () => {
  test('a leaf books, its header does not, and SDC/SCC/SBS are hidden even as leaves', () => {
    const accounts: Account[] = [
      acct({ account_code: '310-0000', account_name: 'CASH AT BANK' }),
      acct({ account_code: '310-0010', account_name: 'CASH AT BANK - MAYBANK', parent_code: '310-0000', acc_money: true, special_type: 'SBK' }),
      acct({ account_code: '300-0000', account_name: 'ACCOUNT RECEIVEABLE', special_type: 'SDC' }),
      acct({ account_code: '400-0000', account_name: 'ACCOUNT PAYABLE', account_type: 'LIABILITY', special_type: 'SCC' }),
      acct({ account_code: '330-0000', account_name: 'STOCK', special_type: 'SBS' }),
      acct({ account_code: '900-A002', account_name: 'ADVERTISEMENT', account_type: 'EXPENSE' }),
    ];
    render(<AccountSelect accounts={accounts} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole('combobox'));
    const options = screen.getAllByRole('option').map((o) => String(o.textContent));
    expect(options.some((t) => t.includes('310-0010'))).toBe(true);
    expect(options.some((t) => t.includes('900-A002'))).toBe(true);
    expect(options.some((t) => t.includes('310-0000'))).toBe(false);
    expect(options.some((t) => t.includes('300-0000'))).toBe(false);
    expect(options.some((t) => t.includes('400-0000'))).toBe(false);
    expect(options.some((t) => t.includes('330-0000'))).toBe(false);
  });
});

describe('postableAccounts — a retired child still makes its parent a header', () => {
  const R006 = acct({ account_code: '900-R006', account_name: 'RENTAL- SHOWROOM', account_type: 'EXPENSE' });
  const R007 = acct({ account_code: '900-R007', account_name: 'SHOWROOM (KLANG LAMA)', account_type: 'EXPENSE', parent_code: '900-R006', is_active: false });
  const R048 = acct({ account_code: '900-R048', account_name: 'RENTAL OF SHOWROOM - 2990S', account_type: 'EXPENSE', parent_code: '900-R006' });
  const AR = acct({ account_code: '300-0000', account_name: 'ACCOUNT RECEIVEABLE', special_type: 'SDC' });

  test('the header with only a retired child is not offered; its live child is; a control stays out of postable but in leaf', () => {
    expect(postableAccounts([R006, R007]).map((a) => a.account_code)).toEqual([]);
    expect(postableAccounts([R006, R007, R048, AR]).map((a) => a.account_code)).toEqual(['900-R048']);
    expect(leafAccounts([R006, R007, R048, AR]).map((a) => a.account_code)).toEqual(['900-R048', '300-0000']);

    render(<AccountSelect accounts={postableAccounts([R006, R007, R048])} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole('combobox'));
    const options = screen.getAllByRole('option').map((o) => String(o.textContent));
    expect(options.some((t) => t.includes('900-R006'))).toBe(false);
    expect(options.some((t) => t.includes('900-R048'))).toBe(true);
  });
});
