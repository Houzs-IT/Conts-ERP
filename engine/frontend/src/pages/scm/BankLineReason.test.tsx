/* A bank line says why its receipt is not in the books, before and after the confirm (finance, 31 Dec 2026). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { BankLine, ReceiptBlock } from './bank-queries';

const confirmMutate = vi.fn();
const idle = () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null, data: undefined });
vi.mock('./bank-queries', async (orig) => ({
  ...(await orig<typeof import('./bank-queries')>()),
  useBookBankReceipt: idle, useMatchBankLine: idle, useMatchBankGroup: idle, useIgnoreBankLine: idle,
  useConfirmBankReceipt: () => ({ ...idle(), mutate: confirmMutate }),
}));
vi.mock('./settlement-queries', async (orig) => ({
  ...(await orig<typeof import('./settlement-queries')>()),
  useChargeChoices: () => ({ data: undefined, isError: false }),
}));

const { OpenLine } = await import('./BankStatementTab');
const { bankLineTab } = await import('./BankLineTabs');

const block: ReceiptBlock = {
  why: 'Its order, TC-SO-2612-017, has no customer account because it is still a draft.',
  fix: 'Link the order to its project and confirm it.', orderNo: 'TC-SO-2612-017', selfCheck: false,
};
const receipt = { id: 55, docNo: 'TC-SO-2612-017', customerName: 'TEA SIEW LAN', amountSen: 192_000, paidAt: '2026-11-18', method: 'transfer', daysApart: 0, named: true };
const line = {
  id: 599, line_no: 599, booked_on: '2026-11-18', description: 'KL48 A-08-08 TEA SIEW LAN', reference: null, amount_sen: 192_000, charge_sen: 0,
  kind: 'OTHER', acquirer_code: null, trading_date: null, merchant_no: null, matched_batch_id: null, split: null, state: 'OPEN',
  posted_je_no: null, note: null, matches: [], entryCandidates: [], candidates: [],
} as BankLine;
const show = (l: BankLine) => render(<MemoryRouter><table><tbody><OpenLine line={l} /></tbody></table></MemoryRouter>);
afterEach(() => { cleanup(); confirmMutate.mockClear(); });

describe('why a bank line is still open', () => {
  test('a confirmed receipt not in the books stays named on the line, under No entry found, with its order to open', () => {
    const l = { ...line, confirmedReceipts: [{ ...receipt, orNumber: 'TC-HOR-2611-055', blocked: block }] };
    expect(bankLineTab(l, new Set())).toBe('no-entry');
    show(l);
    const note = screen.getByRole('note');
    expect(note.textContent).toContain('Receipt confirmed, but not in the books yet');
    expect(note.textContent).toContain('TC-HOR-2611-055 (TEA SIEW LAN) could be this money. Its order, TC-SO-2612-017, has no customer account');
    expect(screen.getByRole('link', { name: 'TC-SO-2612-017' }).getAttribute('href')).toContain('/scm/sales-orders/TC-SO-2612-017');
  });
  test('a waiting receipt that would be refused warns once picked, and can still be confirmed', () => {
    show({ ...line, receiptCandidates: [{ ...receipt, orNumber: 'TC-DraftOR-2612-054', blocked: block }] });
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByRole('radio'));
    expect(screen.getByRole('note').textContent).toContain('this bank line stays open');
    fireEvent.click(screen.getByRole('button', { name: /Confirm the receipt anyway/ }));
    expect(confirmMutate).toHaveBeenCalledWith({ lineId: 599, receiptId: 55 });
  });
  test('one that would post keeps its usual button and no warning', () => {
    show({ ...line, receiptCandidates: [{ ...receipt, orNumber: 'TC-DraftOR-2612-054', blocked: null }] });
    fireEvent.click(screen.getByRole('radio'));
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.getByRole('button', { name: /This is it, confirm/ })).toBeTruthy();
  });
});
