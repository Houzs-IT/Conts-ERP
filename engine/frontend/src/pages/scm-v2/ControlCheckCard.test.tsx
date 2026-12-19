/* The Self-check card of a control account, and booking an invoice the ledger does not have (owner, 19 Dec 2026).
   Pinned: only a sales invoice with no journal offers Book; it asks first, then posts that invoice alone; the journal's
   number is shown, and a refusal prints the server's own reason in full. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../vendor/scm/lib/authed-fetch', () => ({ authedFetch: vi.fn() }));
vi.mock('../../vendor/scm/lib/mutation-error', () => ({ writeFailedAs: () => () => {} }));
const confirmFn = vi.fn(async (_a: unknown) => true);
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => confirmFn }));

import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { ControlCheckCard } from './Accounting';

const mockedFetch = vi.mocked(authedFetch);
type Check = Parameters<typeof ControlCheckCard>[0]['check'];
const draw = (check: Check) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <ControlCheckCard check={check} />
  </QueryClientProvider>,
);
const noJournal = (docNo: string, sen: number) => ({ docNo, docTotalSen: sen, jeTotalSen: 0, diffSen: -sen, note: 'document has no active journal' });
const control = (role: string, driftDocs: Extract<Check, { driftDocs: unknown }>['driftDocs']): Check =>
  ({ role, accountCode: role === 'AR' ? '300-0000' : '400-0000', glBalanceSen: 0, driftDocs, foreignLines: [], ok: driftDocs.length === 0 });
const bookButtons = () => screen.queryAllByRole('button', { name: 'Book' });

beforeEach(() => { mockedFetch.mockReset(); confirmFn.mockReset(); confirmFn.mockResolvedValue(true); });

describe('booking an invoice the ledger does not have', () => {
  test('is offered on a sales invoice with no journal, and on nothing else', () => {
    const { unmount } = draw(control('AR', [
      noJournal('SI-1', 123_456),
      { docNo: 'SI-2', docTotalSen: 100, jeTotalSen: 90, diffSen: -10, note: 'journal total differs from document total' },
      { docNo: 'SI-3', docTotalSen: 0, jeTotalSen: 50, diffSen: 50, note: 'journal active but document is CANCELLED' },
    ]));
    expect(bookButtons()).toHaveLength(1);
    unmount();
    draw(control('AP', [noJournal('PI-1', 500)]));
    expect(screen.getByText('PI-1')).toBeTruthy();
    expect(bookButtons()).toHaveLength(0);
  });

  test('asks first, then books that invoice and shows its journal', async () => {
    mockedFetch.mockResolvedValueOnce({ ok: true, jeNo: 'JE-9', jeId: 'x', totalSen: 123_456 });
    draw(control('AR', [noJournal('SI-1', 123_456), noJournal('SI-2', 50_000)]));
    fireEvent.click(bookButtons()[0]!);
    await waitFor(() => expect(screen.getByText('SI-1 is booked as JE-9.')).toBeTruthy());
    expect(JSON.stringify(confirmFn.mock.calls[0]![0])).toMatch(/Book SI-1 into the ledger\?.*RM 1,234\.56/);
    expect(mockedFetch.mock.calls).toEqual([['/accounting/post/si/SI-1', { method: 'POST' }]]);
    /* It cannot be pressed again while the list is read again; the other one can. */
    expect(screen.getByText('Booked')).toBeTruthy();
    expect(bookButtons()).toHaveLength(1);
  });

  test('a no to the question books nothing', async () => {
    confirmFn.mockResolvedValue(false);
    draw(control('AR', [noJournal('SI-1', 123_456)]));
    fireEvent.click(bookButtons()[0]!);
    await waitFor(() => expect(confirmFn).toHaveBeenCalledTimes(1));
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test('a refusal prints the whole reason and leaves the button', async () => {
    const reason = `${Array.from({ length: 12 }, (_, i) => `WORKS / TRADE_${i}`).join(', ')} have no sales account for this company — bind the sub-category or its group, then post again.`;
    expect(reason.length).toBeGreaterThan(200);
    mockedFetch.mockRejectedValueOnce(Object.assign(new Error("Some of the details weren't accepted."), { status: 400, body: JSON.stringify({ error: 'group_unbound', message: reason }) }));
    draw(control('AR', [noJournal('SI-1', 123_456)]));
    fireEvent.click(bookButtons()[0]!);
    await waitFor(() => expect(screen.getByText(`SI-1 was not booked: ${reason}`)).toBeTruthy());
    expect(bookButtons()).toHaveLength(1);
  });

  test('an invoice that has nothing to book says so', async () => {
    mockedFetch.mockResolvedValueOnce({ ok: true, posted: false, message: 'It is in the opening balances.' });
    draw(control('AR', [noJournal('SI-1', 100)]));
    fireEvent.click(bookButtons()[0]!);
    await waitFor(() => expect(screen.getByText('SI-1 was not booked: It is in the opening balances.')).toBeTruthy());
  });
});
