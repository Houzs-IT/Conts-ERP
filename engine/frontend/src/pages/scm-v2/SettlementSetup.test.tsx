import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import type { MaintenanceData } from './settlement-queries';

const DATA: MaintenanceData = {
  companies: [{ id: 1, code: 'HOUZS', name: 'Houzs Century' }, { id: 2, code: '2990', name: "2990's Home" }],
  merchants: [
    {
      code: 'PBB', display_name: 'PBB', statement_format: 'CSV', has_unique_ref: true,
      fee_method: 'gross-minus-net', date_tolerance_days: 3,
      column_map: { date: 'Date', gross: 'Amount', ref: 'Approval_code', net: 'Net' },
      ready: true, autoMatchable: true,
      byCompany: {
        '1': { enabled: true, linked: true, bankAccountCode: '310-0020', feeAccountCode: '900-B001' },
        '2': { enabled: true, linked: true, bankAccountCode: '310-0010', transitAccountCode: '326-0010' },
      },
    },
    {
      code: 'CIMB', display_name: 'CIMB', statement_format: null, has_unique_ref: null,
      fee_method: null, date_tolerance_days: 3, column_map: null,
      ready: false, autoMatchable: false,
      byCompany: {
        '1': { enabled: false, linked: false, bankAccountCode: null },
        '2': { enabled: false, linked: false, bankAccountCode: null },
      },
    },
  ],
  banks: [
    {
      account_code: '310-0010', account_name: 'Bank — Maybank Current',
      byCompany: {
        '1': { inChart: true, enabled: true, usedBy: [] },
        '2': { inChart: true, enabled: true, usedBy: ['PBB'] },
      },
    },
    {
      account_code: '310-0020', account_name: 'Bank — Hong Leong Current',
      byCompany: {
        '1': { inChart: true, enabled: true, usedBy: ['PBB'] },
        '2': { inChart: false, enabled: false, usedBy: [] },
      },
    },
  ],
  feeAccounts: {
    '1': [{ account_code: '900-B001', account_name: 'BANK CHARGES' }],
    '2': [
      { account_code: '900-B001', account_name: 'BANK CHARGES' },
      { account_code: '900-T009', account_name: 'TERMINAL INTEREST CHARGES' },
    ],
  },
  clearings: {
    '1': [{ account_code: '326-0000', account_name: 'CARD MACHINE CLEARING (EDC)' }],
    '2': [
      { account_code: '326-0000', account_name: 'CARD MACHINE CLEARING (EDC)' },
      { account_code: '326-0010', account_name: 'CARD MACHINE CLEARING — PBB' },
    ],
  },
};

const merchantMutate = vi.fn();
const bankMutate = vi.fn();
const saveLayout = vi.fn();
let bankError: unknown = null;

const saveRule = vi.fn();
const createRule = vi.fn();
vi.mock('./bank-queries', () => ({
  useBankRules: () => ({ data: { rules: [
    { id: 1, acquirer_code: 'PBB', pattern: 'PBB-PBCS', match_field: 'both', trading_date_pattern: null, merchant_pattern: null, sort_order: 20, is_active: true },
  ] }, isLoading: false }),
  useSaveBankRule: () => ({ mutate: saveRule, isPending: false }),
  useCreateBankRule: () => ({ mutate: createRule, isPending: false }),
  useBankConfigs: () => ({ data: { configs: [
    { id: 7, account_code: '310-0010', bank_code: 'MBB', account_no: '0000564418610346', statement_format: 'CSV', delimiter: '|', amount_format: 'integer-sen', credit_indicator: 'CR', column_map: { date: ['EFFECT DATE'], description: ['TRX DESCRIPTION'], amount: ['AMOUNT'], indicator: ['AMOUNT IND'] }, is_active: true },
  ], defaultHeadings: { date: ['Date', 'Transaction Date'], description: ['Transaction Description', 'Remarks'], reference: ['Ref. No.'], credit: ['Deposit', 'Credit Amount'], debit: ['Withdrawal', 'Payment Amount'], amount: ['Amount'], indicator: ['Amount Ind'], balance: ['Balance'] } }, isLoading: false }),
  useSaveBankConfig: () => ({ mutate: saveConfig, isPending: false }),
}));
const saveConfig = vi.fn();

const saveBankDefault = vi.fn();
vi.mock('./accounting-phase1-queries', () => ({
  useVoucherNumbering: () => ({ isLoading: false, data: { digits: 3, accounts: [] } }),
  useSaveVoucherNumbering: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../../vendor/scm/lib/accounting-queries', () => ({
  isControlSpecial: (s: string | null | undefined) => s === 'SDC' || s === 'SCC' || s === 'SBS',
  useAccounts: () => ({ data: { accounts: [
    { account_code: '310-0010', account_name: 'Bank — Maybank', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '900-A002', account_name: 'Advertisement', account_type: 'EXPENSE', is_active: true, acc_money: false },
  ] }, isLoading: false }),
  useAccountRoles: () => ({ data: { roles: { BANK_DEFAULT: '310-0010', AP: '400-0000' }, overridden: {} }, isLoading: false }),
  useSaveBankDefault: () => ({ mutate: saveBankDefault, isPending: false }),
}));

vi.mock('./settlement-queries', () => ({
  useSettlementMaintenance: () => ({ data: DATA, isLoading: false }),
  useSaveMaintenanceMerchant: () => ({ mutate: merchantMutate, isPending: false }),
  useSaveMaintenanceBank: () => ({ mutate: bankMutate, isPending: false, isError: bankError != null, error: bankError }),
  useSaveAcquirerSetup: () => ({ mutate: saveLayout, isPending: false }),
}));

import { SettlementSetup } from './SettlementSetup';

const draw = () => render(<MemoryRouter><SettlementSetup /></MemoryRouter>);

const merchantRow = (code: string) =>
  screen.getByLabelText(`${code} for Houzs Century`).closest('tr') as HTMLElement;

/* Conts (owner, 26 Dec 2026): one name for the page, the one its menu entry and the refusals that send finance here use. */
test('the page is called Bank and voucher numbering', () => {
  draw();
  expect(screen.getByRole('heading', { name: 'Bank and voucher numbering' })).toBeTruthy();
  expect(screen.queryByText(/Reconciliation setup|Recon setup/)).toBeNull();
});

describe('the maintenance table', () => {
  test('companies are the columns, merchants and banks are the rows', () => {
    draw();
    expect(screen.getAllByText('Houzs Century').length).toBeGreaterThan(0);
    expect(screen.getAllByText("2990's Home").length).toBeGreaterThan(0);
    expect((screen.getByLabelText("PBB for Houzs Century") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("CIMB for Houzs Century") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("CIMB for 2990's Home") as HTMLInputElement).checked).toBe(false);
  });

  test('ticking a cell names the company it is for', () => {
    draw();
    fireEvent.click(screen.getByLabelText("CIMB for 2990's Home"));
    expect(merchantMutate).toHaveBeenCalledWith({ companyId: 2, code: 'CIMB', enabled: true });
  });

  test('the same merchant can pay two companies into two different banks', () => {
    draw();
    expect((screen.getByLabelText("PBB bank for Houzs Century") as HTMLSelectElement).value).toBe('310-0020');
    expect((screen.getByLabelText("PBB bank for 2990's Home") as HTMLSelectElement).value).toBe('310-0010');

    fireEvent.change(screen.getByLabelText("PBB bank for Houzs Century"), { target: { value: '310-0010' } });
    expect(merchantMutate).toHaveBeenCalledWith({ companyId: 1, code: 'PBB', bankAccountCode: '310-0010' });
  });

  test('a company is only offered its own banks', () => {
    draw();
    const houzs = screen.getByLabelText("PBB bank for Houzs Century") as HTMLSelectElement;
    const twoNine = screen.getByLabelText("PBB bank for 2990's Home") as HTMLSelectElement;
    expect([...houzs.options].map((o) => o.textContent))
      .toEqual(['money lands in…', 'Bank — Maybank Current', 'Bank — Hong Leong Current']);
    expect([...twoNine.options].map((o) => o.textContent))
      .toEqual(['money lands in…', 'Bank — Maybank Current']);
  });

  test('a merchant this company does not use has no bank to choose', () => {
    draw();
    expect(screen.queryByLabelText("CIMB bank for Houzs Century")).toBeNull();
  });
});

describe('the bank matrix', () => {
  test('ticking a bank names its company, and says who uses it', () => {
    draw();
    fireEvent.click(screen.getByLabelText("310-0010 for Houzs Century"));
    expect(bankMutate).toHaveBeenCalledWith({ companyId: 1, accountCode: '310-0010', enabled: false });
    expect(within(screen.getByLabelText("310-0020 for Houzs Century").closest('td') as HTMLElement).getByText('PBB')).toBeTruthy();
  });

  test('an account missing from a company chart says so instead of offering a tick', () => {
    draw();
    expect(screen.queryByLabelText("310-0020 for 2990's Home")).toBeNull();
    expect(screen.getByText('not in its chart')).toBeTruthy();
  });

  test("the server refusal reaches the screen word for word", () => {
    bankError = Object.assign(new Error("Some of the details weren't accepted."), {
      body: JSON.stringify({ error: 'bank_in_use', message: 'PBB still pays into this account for this company. Point it somewhere else first.' }),
    });
    draw();
    expect(screen.getByText(/PBB still pays into this account/)).toBeTruthy();
    bankError = null;
  });
});

describe('the report layout — the shared half', () => {
  test('it sits outside every company column, and says it is shared', () => {
    draw();
    expect(screen.getAllByText('shared by every company').length).toBe(2);
    fireEvent.click(within(merchantRow('PBB')).getByText('Change'));
    expect(screen.getByText(/Every company reads PBB/)).toBeTruthy();
    expect((screen.getByLabelText('PBB Date heading') as HTMLInputElement).value).toBe('Date');
  });

  test('a required heading left blank is refused here, not at upload time', () => {
    draw();
    fireEvent.click(within(merchantRow('PBB')).getByText('Change'));
    fireEvent.change(screen.getByLabelText('PBB Date heading'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByText(/Fill in the Date heading/)).toBeTruthy();
    expect(saveLayout).not.toHaveBeenCalled();
  });
});

describe('the bank recognition rules card', () => {
  test('a rule edits in place and saves only what changed; a new rule needs acquirer + pattern', () => {
    draw();
    const pattern = screen.getByLabelText('Pattern for PBB rule 1') as HTMLInputElement;
    expect(pattern.value).toBe('PBB-PBCS');
    fireEvent.change(pattern, { target: { value: 'PBB-PBCS|PBCS-IBG' } });
    const saves = screen.getAllByText('Save').map((el) => el.closest('button')!).filter((b) => !b.disabled);
    fireEvent.click(saves[saves.length - 1]!);
    expect(saveRule).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, pattern: 'PBB-PBCS|PBCS-IBG' }),
      expect.anything(),
    );

    fireEvent.change(screen.getByLabelText('New rule acquirer'), { target: { value: 'PBB' } });
    fireEvent.change(screen.getByLabelText('New rule pattern'), { target: { value: 'IBG CREDIT' } });
    fireEvent.click(screen.getByText('Add'));
    expect(createRule).toHaveBeenCalledWith(
      { acquirerCode: 'PBB', pattern: 'IBG CREDIT' },
      expect.anything(),
    );
  });

  test('the Order number field keeps no leading zero and commits the right number', () => {
    draw();
    const order = screen.getByLabelText('Order for PBB rule 1') as HTMLInputElement;
    expect(order.value).toBe('20');
    fireEvent.focus(order);
    fireEvent.change(order, { target: { value: '0100' } });
    expect(order.value).toBe('0100');
    fireEvent.blur(order);
    expect(order.value).toBe('100');
    const saves = screen.getAllByText('Save').map((el) => el.closest('button')!).filter((b) => !b.disabled);
    fireEvent.click(saves[saves.length - 1]!);
    expect(saveRule).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, sortOrder: 100 }),
      expect.anything(),
    );
  });
});

describe('the clearing account per merchant', () => {
  test("2990 sees PBB on its own clearing account and can move it; a change names the company", () => {
    merchantMutate.mockClear();
    draw();
    const pick = screen.getByLabelText("PBB clearing for 2990's Home") as HTMLSelectElement;
    expect(pick.value).toBe('326-0010');
    expect([...pick.options].map((o) => o.value)).toEqual(['326-0000', '326-0010']);
    fireEvent.change(pick, { target: { value: '326-0000' } });
    expect(merchantMutate).toHaveBeenCalledWith({ companyId: 2, code: 'PBB', transitAccountCode: '326-0000' });
    expect((screen.getByLabelText('PBB clearing for Houzs Century') as HTMLSelectElement).value).toBe('326-0000');
  });
});

describe('the bank statements card', () => {
  test('lists the account already set up, and saves a new one with several headings per role as lists', () => {
    saveConfig.mockClear();
    draw();
    expect(screen.getByText('Bank statements')).toBeTruthy();
    expect(screen.getByText('0000564418610346')).toBeTruthy();
    fireEvent.click(screen.getByText('+ Add account'));
    fireEvent.change(screen.getByLabelText('Statement account'), { target: { value: '310-0010' } });
    fireEvent.change(screen.getByLabelText('Bank'), { target: { value: 'HLB' } });
    fireEvent.change(screen.getByLabelText('Account number'), { target: { value: '23600602788' } });
    fireEvent.change(screen.getByLabelText('Date headings'), { target: { value: 'Date, Transaction Date' } });
    fireEvent.change(screen.getByLabelText('Reference headings (joined)'), { target: { value: 'Ref. No., Sender / Receiver Name' } });
    fireEvent.click(screen.getByText('Save statement setup'));
    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0]![0]).toMatchObject({
      accountCode: '310-0010', bankCode: 'HLB', accountNo: '23600602788', statementFormat: 'CSV', amountFormat: 'decimal',
      columnMap: { date: ['Date', 'Transaction Date'], reference: ['Ref. No.', 'Sender / Receiver Name'] },
    });
    expect((saveConfig.mock.calls[0]![0] as { columnMap: Record<string, unknown> }).columnMap.description).toBeUndefined();
  });
});

describe('the merchant fee account', () => {
  test('is offered per company, from that company own chart', () => {
    draw();
    const row = merchantRow('PBB');
    const houzs = within(row).getByLabelText('PBB fee account for Houzs Century') as HTMLSelectElement;
    const c2990 = within(row).getByLabelText("PBB fee account for 2990's Home") as HTMLSelectElement;
    expect([...houzs.options].map((o) => o.value).filter(Boolean)).toEqual(['900-B001']);
    expect([...c2990.options].map((o) => o.value).filter(Boolean)).toEqual(['900-B001', '900-T009']);
  });

  test('shows what is set, and saves the pick against that company alone', () => {
    merchantMutate.mockClear();
    draw();
    const row = merchantRow('PBB');
    const houzs = within(row).getByLabelText('PBB fee account for Houzs Century') as HTMLSelectElement;
    expect(houzs.value).toBe('900-B001');

    fireEvent.change(within(row).getByLabelText("PBB fee account for 2990's Home"), {
      target: { value: '900-T009' },
    });
    expect(merchantMutate).toHaveBeenCalledWith({ companyId: 2, code: 'PBB', feeAccountCode: '900-T009' });
  });

  test('names a fee account this chart cannot post to', () => {
    const was = DATA.merchants[0]!.byCompany['1']!;
    DATA.merchants[0]!.byCompany['1'] = { ...was, feeAccountCode: '930-0000' };
    draw();
    const row = merchantRow('PBB');
    expect(within(row).getByText(/930-0000, which this chart cannot post to/)).toBeTruthy();
    DATA.merchants[0]!.byCompany['1'] = was;
  });

  test('says nothing of the sort when the account is one the chart offers', () => {
    draw();
    const row = merchantRow('PBB');
    expect(within(row).queryByText(/cannot post to/)).toBeNull();
  });
});
