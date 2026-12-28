// Collections > Outstanding answers "who owes us?" (finance walk W5-40). It opened on a card called "SO" listing
// drafts, showed eight abbreviations, and its "SI 3 (RM 1,140.00 outstanding)" sat beside a Debtor aging of
// RM 29,625.00 with nothing to say why. It now opens on the customer invoices, names every card in full, and says
// under each total what that total counts.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const asked: string[] = [];
const ROWS: Record<string, Array<Record<string, unknown>>> = {
  si: [{ id: 'si-1', invoice_number: 'TC-SI-2611-005', invoice_date: '2026-11-26', due_date: null, debtor_name: 'MS LIMA', total_sen: 114_000, paid_sen: 0, so_deposit_applied_sen: 0, credit_notes_sen: 0, outstanding_sen: 114_000, status: 'PARTIALLY_PAID' }],
  so: [{ doc_no: 'TC-SO-2611-009', so_date: '2026-11-26', debtor_name: 'MR TANGO', status: 'RENO_CONFIRMED', total_revenue_sen: 1_802_000 }],
};

vi.mock('../../vendor/scm/lib/outstanding-queries', () => ({
  useOutstanding: (module: string) => { asked.push(module); return { data: { rows: ROWS[module] ?? [] }, isLoading: false }; },
  useOutstandingSummary: () => ({ data: { summary: {
    po: { count: 8 }, grn: { count: 17 }, pi: { count: 1, total_outstanding_sen: 70_000 }, pr: { count: 0 },
    so: { count: 13 }, do: { count: 19 }, si: { count: 3, total_outstanding_sen: 114_000, deposit_applied: true },
  } }, isLoading: false }),
  useOutstandingPoLines: () => ({ data: { rows: [] }, isLoading: false }),
}));

import { Outstanding } from './Outstanding';

const draw = () => render(<MemoryRouter><Outstanding /></MemoryRouter>);
const card = (name: string) => screen.getByText(name).closest('button')!;

beforeEach(() => { asked.length = 0; });

describe('Outstanding: who owes us', () => {
  test('it opens on the customer invoices, not on the sales orders', () => {
    draw();
    expect(asked[0]).toBe('si');
    expect(screen.getByText('1 customer invoices (outstanding)')).toBeTruthy();
    expect(screen.getByText('TC-SI-2611-005')).toBeTruthy();
  });

  test('every card has its full name; no card is an abbreviation', () => {
    draw();
    for (const name of ['Purchase orders', 'Goods received', 'Purchase invoices', 'Purchase returns', 'Sales orders', 'Delivery orders', 'Customer invoices', 'Purchase order lines to chase']) {
      expect(card(name)).toBeTruthy();
    }
    for (const short of ['PO', 'GRN', 'PI', 'PR', 'SO', 'DO', 'SI', 'PO Chasing']) expect(screen.queryByText(short)).toBeNull();
  });

  test('under each total, one line says what it counts', () => {
    draw();
    const invoices = card('Customer invoices').textContent;
    expect(invoices).toContain('1,140.00 outstanding');
    expect(invoices).toContain('Issued invoices not fully paid, less the deposit taken on the order. Drafts are left out.');
    // The line that explains the gap to Debtor aging.
    expect(invoices).toContain('Debtor aging can be higher: it reads the ledger, which also holds signed contracts not invoiced yet.');
    expect(card('Sales orders').textContent).toContain('drafts included. A count of open orders, not money owed.');
    expect(card('Purchase invoices').textContent).toContain('Supplier invoices not fully paid: total less paid.');
    for (const name of ['Purchase orders', 'Goods received', 'Purchase returns', 'Delivery orders', 'Purchase order lines to chase']) {
      expect(card(name).textContent.length).toBeGreaterThan(name.length + 30);
    }
  });

  test('a status and a date read as words and a date, not as stored values', () => {
    draw();
    fireEvent.click(card('Sales orders'));
    expect(asked.at(-1)).toBe('so');
    const row = within(screen.getByText('TC-SO-2611-009').closest('tr')!);
    expect(row.queryByText('RENO_CONFIRMED')).toBeNull();
    /* The sales order list's own word for a contract, from status-pill.ts (W5-40). */
    expect(row.getByText('Contract confirmed')).toBeTruthy();
    expect(row.queryByText('2026-11-26')).toBeNull();
  });
});
