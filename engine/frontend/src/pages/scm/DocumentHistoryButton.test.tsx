/* The history of an AP invoice and of a hand-written journal, as their pages show it (owner, 28 Dec 2026: before anybody
   changes an odd entry, find out who entered it). Pinned:
     · who did what, in words; a line's change under the line's number, its money as money;
     · from before the history was kept: when it was entered, and that no name was; never the shared account it is stamped with;
     · a history that did not load says so, and nothing about who;
     · Esc closes the drawer and leaves the pop-out it was opened from. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (orig) => ({ ...(await orig<typeof import('../../vendor/scm/lib/authed-fetch')>()), authedFetch }));

import { Modal } from '../../vendor/scm/components/Modal';
import { DocumentHistoryButton } from './DocumentHistoryDrawer';

const SHARED = '00000000-0000-4000-8000-000000000001';
const OLD = { created_at: '2026-11-05T02:32:00Z', created_by: SHARED, posted_at: '2026-11-05T02:40:00Z', posted_by: 'Aina' };
const row = (action: string, who: string, field_changes: Array<{ field: string; from?: unknown; to?: unknown }> = [], over: { id?: string; note?: string; created_at?: string } = {}) => ({
  id: `${action}-${who}`, entity_type: 'AP_INVOICE', entity_id: 'bill-1', entity_doc_no: 'HC-API-2612-001', action, actor_id: null, actor_name_snapshot: who,
  field_changes, status_snapshot: null, source: null, note: null, created_at: '2026-12-09T03:00:00Z', ...over,
});

const show = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const bill = (record: object = OLD) => <DocumentHistoryButton doc="AP_INVOICE" id="bill-1" label="HC-API-2612-001" record={record} />;
const open = () => { fireEvent.click(screen.getByRole('button', { name: 'History' })); return screen.getByRole('dialog', { name: /history$/ }); };

beforeEach(() => { authedFetch.mockReset(); });

describe('what the drawer says', () => {
  test('an AP invoice: who entered it, who changed which line, and to how much', async () => {
    authedFetch.mockResolvedValue({ entries: [
      row('UPDATE', 'Ben', [{ field: 'line1.amountSen', from: 120_000, to: 130_000 }, { field: 'line1.project', from: null, to: 'SHOWROOM' }, { field: 'totalSen', from: 128_000, to: 138_000 }], { created_at: '2026-12-10T03:00:00Z' }),
      row('CREATE', 'Aina', [{ field: 'status', from: null, to: 'DRAFT' }]),
    ] });
    show(bill());
    expect(authedFetch).not.toHaveBeenCalled();
    const drawer = open();
    await within(drawer).findByText('entered this invoice');
    expect(authedFetch).toHaveBeenCalledWith('/entity-audit-log/AP_INVOICE/bill-1');
    expect(drawer.textContent).toContain('Aina entered this invoiceDraft09/12/2026 11:00');
    expect(drawer.textContent).toContain('Ben changed the details10/12/2026 11:00');
    expect(drawer.textContent).not.toContain('not recorded');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Changes (3)' }));
    expect(drawer.textContent).toContain('Line 1 amountRM 1,200.00→RM 1,300.00');
    expect(drawer.textContent).toContain('Line 1 projectSHOWROOM');
    expect(drawer.textContent).toContain('TotalRM 1,280.00→RM 1,380.00');
  });

  test('a journal: its own words, its debit and credit as money', async () => {
    authedFetch.mockResolvedValue({ entries: [
      row('REVERSE', 'Ben', [{ field: 'status', from: 'POSTED', to: 'REVERSED' }, { field: 'reversalJeNo', to: 'JE-2612-0009' }], { created_at: '2026-12-10T03:00:00Z' }),
      row('UPDATE', 'Ben', [{ field: 'line2.creditSen', from: 5_000, to: 6_000 }, { field: 'line2.description', from: 'Rent', to: 'Rent, December' }], { created_at: '2026-12-09T05:00:00Z' }),
      row('CREATE', 'Aina', [], { note: 'Edited from JE-2612-0001' }),
    ] });
    show(<DocumentHistoryButton doc="JOURNAL_ENTRY" id="je-1" label="JE-2612-0002" record={OLD} style={{ color: 'black' }} />);
    const drawer = open();
    await within(drawer).findByText('entered this journal');
    expect(authedFetch).toHaveBeenCalledWith('/entity-audit-log/JOURNAL_ENTRY/je-1');
    expect(drawer.textContent).toContain('Ben reversed this journalReversed');
    expect(drawer.textContent).toContain('“Edited from JE-2612-0001”');
    for (const changes of within(drawer).getAllByRole('button', { name: 'Changes (2)' })) fireEvent.click(changes);
    expect(drawer.textContent).toContain('Reversal GL entry noJE-2612-0009');
    expect(drawer.textContent).toContain('Line 2 creditRM 50.00→RM 60.00');
    expect(drawer.textContent).toContain('Line 2 noteRent→Rent, December');
  });
});

describe('a record from before its history was kept', () => {
  test('nothing in the history: when it was entered, and that no name was kept; the shared account is not named', async () => {
    authedFetch.mockResolvedValue({ entries: [] });
    show(bill());
    const drawer = open();
    expect(await within(drawer).findByText('Entered on 05/11/2026 10:32. Who entered it was not recorded.')).toBeTruthy();
    expect(within(drawer).getByText('Posted on 05/11/2026 10:40 by Aina.')).toBeTruthy();
    expect(drawer.textContent).not.toMatch(/No history yet|Someone|The Conts ERP/);
    expect(drawer.textContent).not.toContain(SHARED);
  });

  test('changed since: the change with its person, and underneath what came before', async () => {
    authedFetch.mockResolvedValue({ entries: [row('UPDATE', 'Ben', [{ field: 'dueDate', from: null, to: '2026-12-31' }])] });
    show(bill());
    const drawer = open();
    await within(drawer).findByText('changed the details');
    expect(drawer.textContent!.indexOf('Ben changed the details')).toBeLessThan(drawer.textContent!.indexOf('Who entered it was not recorded.'));
  });

  test('a history that did not load says that, not that nobody was recorded', async () => {
    authedFetch.mockRejectedValue(Object.assign(new Error('Your role cannot open the accounts.'), { status: 403 }));
    show(bill());
    const drawer = open();
    expect(await within(drawer).findByText('Your role cannot open the accounts.')).toBeTruthy();
    expect(drawer.textContent).not.toContain('not recorded');
  });

  test('a record that keeps nothing of itself: as before', async () => {
    authedFetch.mockResolvedValue({ entries: [] });
    show(<DocumentHistoryButton doc="PURCHASE_ORDER" id="po-1" label="HC-PO-2612-001" />);
    expect(await within(open()).findByText('No history yet.')).toBeTruthy();
  });
});

describe('opened from a pop-out', () => {
  test('Esc closes the history first, and the bill only when pressed again; so does a click beside the drawer', async () => {
    authedFetch.mockResolvedValue({ entries: [] });
    const closeBill = vi.fn();
    show(<Modal title="A bill" ariaLabel="A bill" onClose={closeBill} actions={bill()}>Lines</Modal>);
    const drawer = open();
    await within(drawer).findByText(/not recorded/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'AP invoice history' })).toBeNull();
    open();
    const beside = screen.getByRole('dialog', { name: 'AP invoice history' }).previousElementSibling!;
    fireEvent.mouseDown(beside);
    fireEvent.click(beside);
    expect(screen.queryByRole('dialog', { name: 'AP invoice history' })).toBeNull();
    expect(closeBill).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeBill).toHaveBeenCalledTimes(1);
  });
});
