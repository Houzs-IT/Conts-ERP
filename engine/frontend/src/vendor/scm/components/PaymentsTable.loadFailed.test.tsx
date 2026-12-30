import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

const { read } = vi.hoisted(() => ({ read: { current: { data: undefined as unknown, isLoading: false, isError: false } } }));

vi.mock('../lib/sales-order-queries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useSalesOrderPayments: () => read.current,
  useAddSalesOrderPayment: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useEditSalesOrderPayment: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useAttachSalesOrderPaymentSlip: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteSalesOrderPayment: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => false, user: { permissions: [] } }) }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ staff: null }) }));
vi.mock('../lib/admin-queries', () => ({ useStaff: () => ({ data: [] }), usePickableStaff: () => ({ data: [] }) }));
vi.mock('../lib/so-dropdown-options-queries', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useSoDropdownOptions: () => ({ data: undefined }) }));
vi.mock('../lib/so-money-queries', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useConvertSources: () => ({ data: { sources: [] } }) }));
vi.mock('./OrderMoneyPanel', () => ({ OrderMoneyPanel: () => null }));
vi.mock('./RefundsLine', () => ({ RefundsLine: () => null }));
vi.mock('./NotifyDialog', () => ({ useNotify: () => vi.fn() }));
vi.mock('./ConfirmDialog', () => ({ useConfirm: () => vi.fn(), usePrompt: () => vi.fn() }));
vi.mock('../../../lib/unsavedWork', () => ({ useUnsavedWork: () => undefined }));

import { PaymentsTable } from './PaymentsTable';

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PaymentsTable docNo="SO-2612-001" grandTotalSen={500_000} />
  </QueryClientProvider>,
);
const NOTHING = /No payments recorded yet/;
const amounts = () => screen.getAllByRole<HTMLInputElement>('textbox').map((el) => el.value);

afterEach(cleanup);

it('payments that did not load: says so, shows no paid figure or balance, and a new row is not the whole total', () => {
  read.current = { data: undefined, isLoading: false, isError: true };
  const { container } = open();
  expect(container.textContent).toContain("Couldn't load the payments. Some may already be recorded.");
  expect(screen.queryByText(NOTHING)).toBeNull();
  expect(container.textContent).toContain('— transactions');
  expect(container.textContent).not.toContain('5,000');
  fireEvent.click(screen.getByRole('button', { name: /Add Payment/ }));
  expect(amounts()).not.toContain('5,000.00');
});

it('payments that loaded: a new row is what is left to pay', () => {
  read.current = { data: [{ id: 'p1', amount_sen: 200_000, paid_at: '2026-12-01', method: 'cash' }], isLoading: false, isError: false };
  open();
  fireEvent.click(screen.getByRole('button', { name: /Add Payment/ }));
  expect(amounts()).toContain('3,000.00');
});

it('loaded and none recorded: the whole balance is owing', () => {
  read.current = { data: [], isLoading: false, isError: false };
  const { container } = open();
  expect(screen.getByText(NOTHING)).toBeTruthy();
  expect(container.textContent).toContain('0 transactions');
  expect(container.textContent).toContain('5,000');
});
