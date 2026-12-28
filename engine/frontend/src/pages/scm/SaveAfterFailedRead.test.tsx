// A settings card offers no Save until its saved values have been read, and says so when the read failed.
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ q: {} as Record<string, unknown>, save: vi.fn(), refetch: vi.fn() }));

vi.mock('../../vendor/scm/lib/deposit-invoice-queries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDepositInvoiceSettings: () => state.q,
  useSaveDepositInvoiceSettings: () => ({ mutate: state.save, isPending: false }),
  useIssueMissingDepositInvoices: () => ({ mutate: vi.fn(), isPending: false }),
  useInvoiceDeliveredOrders: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('./bank-queries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useBankConfigs: () => state.q,
  useSaveBankConfig: () => ({ mutate: state.save, isPending: false }),
}));
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAccounts: () => ({ data: { accounts: [] } }),
}));

import { SwitchCard } from './DepositInvoices';
import { BankStatementsCard } from './SettlementSetup';

const SAVED = { settings: { enabled: true, fromDate: '2026-01-05' } };
const read = (data: unknown, isError = false) => ({ data, isError, isLoading: !data && !isError, error: isError ? new Error('ZZ') : null, refetch: state.refetch });
const box = () => screen.queryByLabelText('Issue a deposit invoice for every customer payment') as HTMLInputElement | null;

beforeEach(() => { state.save.mockReset(); state.refetch.mockReset(); });

describe('deposit invoice switch', () => {
  test('loading: no switch and no Save', () => {
    state.q = read(undefined);
    render(<SwitchCard />);
    expect(box()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
  test('a failed read, with or without an older copy, offers only Try again', () => {
    for (const data of [undefined, SAVED]) {
      state.q = read(data, true);
      const view = render(<SwitchCard />);
      expect(box()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      view.unmount();
    }
    expect(state.refetch).toHaveBeenCalledTimes(2);
  });
  test('the part not changed here is sent as last read', () => {
    state.q = read(SAVED);
    const view = render(<SwitchCard />);
    fireEvent.click(box()!);
    state.q = read({ settings: { enabled: true, fromDate: '2026-02-09' } });
    view.rerender(<SwitchCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(state.save.mock.calls[0]![0]).toEqual({ enabled: false, fromDate: '2026-02-09' });
  });
});

describe('bank statement setup', () => {
  test('nothing can be added until the setup has been read', () => {
    for (const q of [read(undefined), read(undefined, true), read({ configs: [] }, true)]) {
      state.q = q;
      const view = render(<BankStatementsCard />);
      expect(screen.queryByRole('button', { name: '+ Add account' })).toBeNull();
      expect(screen.queryByText(/No account takes a statement yet/)).toBeNull();
      view.unmount();
    }
    state.q = read(undefined, true);
    render(<BankStatementsCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.refetch).toHaveBeenCalled();
  });
  test('once read, an account can be added', () => {
    state.q = read({ configs: [], defaultHeadings: {} });
    render(<BankStatementsCard />);
    expect(screen.getByRole('button', { name: '+ Add account' })).toBeTruthy();
    expect(screen.getByText(/No account takes a statement yet/)).toBeTruthy();
  });
});
