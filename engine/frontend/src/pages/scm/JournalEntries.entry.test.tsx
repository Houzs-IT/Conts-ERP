// Which entry's card stands open. A link to one entry (?entry=JE-…, from the bank reconciliation; finance, 22 Dec 2026):
// the page searches its day for the number and opens that card, once. An entry just saved: its card opens, whatever month
// the list shows (the month's salaries are entered the month after, so the draft is not in it).

import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';

const { paged } = vi.hoisted(() => ({ paged: vi.fn() }));
vi.mock('../../vendor/scm/lib/accounting-queries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()), useAccounts: () => ({ data: { accounts: [] } }),
}));
vi.mock('./accounting-phase1-queries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()), useJournalEntriesGroupedPaged: paged,
}));
vi.mock('./JournalEntryCards', async (orig) => ({
  ...(await orig<Record<string, unknown>>()), JeDetailCard: ({ id }: { id: string }) => <div>card {id}</div>,
  NewJournalForm: ({ onDone }: { onDone: (entryId: string) => void }) => <button type="button" onClick={() => onDone('saved')}>save</button>,
}));

import { JournalTab } from './JournalEntries';
import { journalEntryHref } from './finance/FinanceDocLink';

const entry = (id: string, je_no: string) => ({
  id, je_no, entry_date: '2026-11-10', source_type: 'ACJ', source_doc_no: 'HPV-2611-195', narration: null, total_debit_sen: 650, total_credit_sen: 650,
  posted: true, posted_at: null, reversed: false, created_at: '', journal_class: 'BANK', doc: 'HPV-2611-195', doc2: null, who: null, reference: null, lines: [],
});
const at = (ui: ReactNode, url: string) => (
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter></QueryClientProvider>
);
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.documentElement.removeAttribute('style'); });

test('the entry named in the address is searched for on its day and opened', () => {
  paged.mockReturnValue({ data: { journalEntries: [entry('a', 'JE-2611-0321'), entry('b', 'JE-2611-0322')], total: 2 }, isLoading: false, isError: false });
  render(at(<JournalTab />, journalEntryHref('JE-2611-0322', '2026-11-10')));
  expect(paged.mock.calls[0]?.[0]).toMatchObject({ from: '2026-11-10', to: '2026-11-10', q: 'JE-2611-0322' });
  expect(screen.getByText('card b')).toBeTruthy();
  expect(screen.queryByText('card a')).toBeNull();
});

test('without one, nothing opens by itself', () => {
  render(at(<JournalTab />, '/scm/accounting?tab=je&from=2026-11-10&to=2026-11-10'));
  expect(screen.queryByText(/^card /)).toBeNull();
});

test('an entry just saved opens in the place of its form, though the list does not have it', () => {
  paged.mockReturnValue({ data: { journalEntries: [entry('a', 'JE-2612-0001')], total: 1 }, isLoading: false, isError: false });
  render(at(<JournalTab />, '/scm/accounting?tab=je&from=2026-12-01&to=2026-12-28'));
  fireEvent.click(screen.getByText('New manual journal'));
  fireEvent.click(screen.getByText('save'));
  expect(screen.getByText('card saved')).toBeTruthy();
  expect(screen.queryByText('save')).toBeNull();
  expect(screen.getByText('New manual journal')).toBeTruthy();
});

test('a card opened from further down the page is brought into view; one in view stays where it is', () => {
  paged.mockReturnValue({ data: { journalEntries: [entry('a', 'JE-2612-0001'), entry('b', 'JE-2612-0002')], total: 2 }, isLoading: false, isError: false });
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  render(at(<JournalTab />, '/scm/accounting?tab=je&from=2026-12-01&to=2026-12-28'));
  fireEvent.click(screen.getByLabelText('Open JE-2612-0001'));
  expect(scroll).not.toHaveBeenCalled();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: -900 } as DOMRect);
  fireEvent.click(screen.getByLabelText('Open JE-2612-0002'));
  expect(scroll.mock.calls).toEqual([[{ block: 'start' }]]);
});

test('a card under the pinned title is not in view: its first row, with Post, comes out below the title', () => {
  paged.mockReturnValue({ data: { journalEntries: [entry('a', 'JE-2612-0001'), entry('b', 'JE-2612-0002')], total: 2 }, isLoading: false, isError: false });
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  document.documentElement.style.setProperty('--page-header-offset', '99px');
  const top = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 99 } as DOMRect);
  render(at(<JournalTab />, '/scm/accounting?tab=je&from=2026-12-01&to=2026-12-28'));
  fireEvent.click(screen.getByLabelText('Open JE-2612-0001'));
  expect(scroll).not.toHaveBeenCalled();
  top.mockReturnValue({ top: 17 } as DOMRect);
  fireEvent.click(screen.getByLabelText('Open JE-2612-0002'));
  expect(scroll.mock.calls).toEqual([[{ block: 'start' }]]);
  expect((scroll.mock.contexts[0] as HTMLElement).style.scrollMarginTop).toBe('calc(var(--page-header-offset, 0px) + 12px)');
});
