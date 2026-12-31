// The journal by unit or project (finance, 30 Dec 2026: "add a column for project/unit to filter, and a selection on
// top"): each line names its unit or project; with one picked the server sends the entries that have it, and of each only
// its own lines are listed, with how many are not.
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
vi.mock('../../conts/Pickers', () => ({
  UnitPicker: ({ onChange, ariaLabel }: { onChange: (id: string | null) => void; ariaLabel: string }) => <button type="button" aria-label={ariaLabel} onClick={() => onChange('u-sv2')}>unit</button>,
  ProjectPicker: ({ onChange, ariaLabel }: { onChange: (id: number | null) => void; ariaLabel: string }) => <button type="button" aria-label={ariaLabel} onClick={() => onChange(7)}>project</button>,
}));

import { JournalTab, journalCsv, onlyTheLinesOf } from './JournalEntries';
import { journalPagedPath, type JournalEntryGrouped, type JournalLineLite } from './accounting-phase1-queries';

const line = (line_no: number, account_code: string, debit_sen: number, credit_sen: number, tag: Partial<JournalLineLite>): JournalLineLite =>
  ({ line_no, account_code, debit_sen, credit_sen, party_name: null, notes: null, unit_id: null, project_id: null, unit: null, project: null, ...tag });
const SV2 = { unit_id: 'u-sv2', unit: 'SV2 Tower C&D C-10-09' }, SUNWAY = { unit_id: 'u-sun', unit: 'Sunway A-25-08' };
const OWM: JournalEntryGrouped = {
  id: 'a', je_no: 'JE-2611-1479', entry_date: '2026-11-30', source_type: 'OWM', source_doc_no: 'OWM-2026-11', narration: 'Our fee', total_debit_sen: 87_250, total_credit_sen: 87_250,
  posted: true, posted_at: null, reversed: false, created_at: '', journal_class: 'GENERAL', doc: 'OWM-2026-11', doc2: null, who: null, reference: null,
  lines: [line(1, '405-0004', 27_250, 0, SV2), line(2, '550-0100', 0, 27_250, SV2), line(3, '405-0004', 60_000, 0, SUNWAY), line(4, '550-0100', 0, 60_000, SUNWAY)],
};
const at = (url: string) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><JournalTab /></MemoryRouter></QueryClientProvider>,
);
const cells = (c: HTMLElement) => [...c.querySelectorAll('[data-col="unit-project"]')].map((x) => x.textContent);
afterEach(cleanup);

test('every line names its unit; picking one asks the server for it and lists only its lines', () => {
  paged.mockReturnValue({ data: { journalEntries: [OWM], total: 1 }, isLoading: false, isError: false });
  const { container } = at('/scm/accounting?tab=je&from=2026-11-01&to=2026-12-30');
  expect(cells(container)).toEqual([SV2.unit, SV2.unit, SUNWAY.unit, SUNWAY.unit]);
  expect(screen.queryByText(/not shown/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Journal unit'));
  expect(paged.mock.lastCall?.[0]).toMatchObject({ unit: 'u-sv2', project: null, page: 0 });
  expect(cells(container)).toEqual([SV2.unit, SV2.unit]);
  expect(screen.getByText('2 other lines not shown. Click the entry to see all of it.')).toBeTruthy();
});

test('a project is read off the address and picked on top; both go to the server', () => {
  paged.mockReturnValue({ data: { journalEntries: [], total: 0 }, isLoading: false, isError: false });
  at('/scm/accounting?tab=je&from=2026-11-01&to=2026-12-30&unit=u-sv2');
  fireEvent.click(screen.getByLabelText('Journal project'));
  const asked = paged.mock.lastCall![0];
  expect(asked).toMatchObject({ unit: 'u-sv2', project: 7 });
  const sent = new URLSearchParams(journalPagedPath(asked).split('?')[1]);
  expect([sent.get('unit'), sent.get('project')]).toEqual(['u-sv2', '7']);
});

test('the export has the unit and project of each line, and only the lines listed', () => {
  const rows = journalCsv(onlyTheLinesOf([OWM], 'u-sun', null), () => '').split('\n');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toContain('Note,Unit,Project,Line debit');
  expect(rows[1]).toContain('405-0004,,,,Sunway A-25-08,,600.00,');
  expect(onlyTheLinesOf([OWM], 'u-other', null)).toEqual([]);
});
