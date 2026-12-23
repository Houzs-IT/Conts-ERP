// Older vouchers on "Not on the bank yet" (owner 2026-12-18). HLB November 2026,
// lines 35 and 44: U Mobile RM 72.10 twice on 02/11 for Skyline C10-13, paid on
// AutoCount's HPV-2610-360 (JE-2610-0715, 23/10/2026) — RM 144.20 for October and
// November together. The month's list starts at the first statement, so the
// voucher could not be ticked. Pinned: it is found by a search, ticked, and the
// bar at the foot sends both lines against it once the totals agree.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import type { BankLine, LedgerEntry } from './bank-queries';

const groupMutate = vi.fn();
vi.mock('./bank-queries', () => ({
  useMatchBankGroup: () => ({ mutate: groupMutate, isPending: false, isError: false, error: null }),
  useBookBankReceipt: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useMatchBankLine: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useConfirmBankReceipt: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null, data: undefined }),
}));
vi.mock('./BankStatementTab', () => ({
  BookAllMatched: () => null, DepWd: () => null, DoneLine: () => null, certainAllocation: () => null,
  decisionKey: (l: { id: number }) => String(l.id),
  OpenLine: ({ line, isPicked, onPick }: { line: BankLine; isPicked: boolean; onPick: () => void }) => (
    <tr><td><input type="checkbox" aria-label={`Pick line ${line.line_no}`} checked={isPicked} onChange={onPick} /></td></tr>
  ),
}));

import { LineTabBody, olderVoucherMatches } from './BankLineTabs';
import { ReconcilePickProvider } from './bank-reconcile-pick';

const line = (id: number, amountSen: number): BankLine => ({
  id, line_no: id, booked_on: '2026-11-02', description: '30532922439 U MOBILE POSTPAID', reference: null, amount_sen: amountSen, charge_sen: 0,
  kind: 'OTHER', acquirer_code: null, trading_date: null, merchant_no: null, matched_batch_id: null, split: null,
  state: 'OPEN', posted_je_no: null, note: null, matches: [], candidates: [], entryCandidates: [],
});
const HPV360: LedgerEntry = {
  jeNo: 'JE-2610-0715', entryDate: '2026-10-23', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-360', debitSen: 0, creditSen: 14420,
  partyName: 'U MOBILE SDN. BHD.', detail: 'SKYLINE C10-13 WIFI OCT - NOV26',
};
const HPV303: LedgerEntry = {
  jeNo: 'JE-2610-0594', entryDate: '2026-10-19', sourceType: 'ACJ', sourceDocNo: 'HPV-2610-303', debitSen: 0, creditSen: 3500,
  partyName: 'U MOBILE SDN. BHD.', detail: 'OFFICE PHONE EXPENSE SEP 26',
};
const L35 = line(35, -7210);
const L44 = line(44, -7210);

const Month = ({ tab }: { tab: 'no-entry' | 'not-on-bank' }) => (
  <MemoryRouter>
    <ReconcilePickProvider lines={[L35, L44]} entries={[HPV360, HPV303]}>
      <LineTabBody tab={tab} lines={[L35, L44]} entries={[]} older={[HPV360, HPV303]} locked={false} periodTo="2026-11-30"
        chooseAnyway={new Set()} onNotThis={() => {}} />
    </ReconcilePickProvider>
  </MemoryRouter>
);

describe('older vouchers', () => {
  test('a search finds a voucher by its number, its unit or its amount — every word', () => {
    expect(olderVoucherMatches(HPV360, 'hpv-2610-360')).toBe(true);
    expect(olderVoucherMatches(HPV360, 'C10-13 wifi')).toBe(true);
    expect(olderVoucherMatches(HPV360, '144.20')).toBe(true);
    expect(olderVoucherMatches(HPV360, 'C10-13 office')).toBe(false);
    expect(olderVoucherMatches(HPV360, '   ')).toBe(false);
  });

  test('none is listed until searched for; the search shows the ones that fit', () => {
    render(<Month tab="not-on-bank" />);
    expect(screen.getByText(/2 payment vouchers from the six months before this month/)).toBeTruthy();
    expect(screen.queryByText('JE-2610-0715')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search older vouchers'), { target: { value: 'C10-13' } });
    expect(screen.getByText('JE-2610-0715')).toBeTruthy();
    expect(screen.queryByText('JE-2610-0594')).toBeNull();
  });

  test('two RM 72.10 lines and the RM 144.20 voucher agree, and are sent as one group', () => {
    /* Both tabs under one provider, as a month keeps it mounted across tabs. */
    render(
      <MemoryRouter>
        <ReconcilePickProvider lines={[L35, L44]} entries={[HPV360, HPV303]}>
          <LineTabBody tab="no-entry" lines={[L35, L44]} entries={[]} older={[HPV360, HPV303]} locked={false} periodTo="2026-11-30" chooseAnyway={new Set()} onNotThis={() => {}} />
          <LineTabBody tab="not-on-bank" lines={[L35, L44]} entries={[]} older={[HPV360, HPV303]} locked={false} periodTo="2026-11-30" chooseAnyway={new Set()} onNotThis={() => {}} />
        </ReconcilePickProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText('Pick line 35'));
    fireEvent.click(screen.getByLabelText('Pick line 44'));
    fireEvent.change(screen.getByLabelText('Search older vouchers'), { target: { value: 'HPV-2610-360' } });
    fireEvent.click(screen.getByLabelText('Older entry JE-2610-0715 for the picked movements'));
    const bar = screen.getByRole('region', { name: 'Match the ticked movements and entries' });
    expect(within(bar).getByText('The totals agree.')).toBeTruthy();
    /* Still listed once the search is cleared — a ticked voucher stays in view. */
    fireEvent.change(screen.getByLabelText('Search older vouchers'), { target: { value: '' } });
    expect(screen.getByText('JE-2610-0715')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: /These are that entry/ }));
    expect(groupMutate).toHaveBeenCalledWith({ lineIds: [35, 44], jeNos: ['JE-2610-0715'] }, expect.anything());
  });
});

/* Money in a receipt is waiting for (finance, 21 Dec 2026): never "No entry" — a person picks the receipt. */
describe('a credit with a waiting receipt', () => {
  test('sits under To choose, not No entry', async () => {
    const { bankLineTab } = await import('./BankLineTabs');
    const credit = { ...line(7, 100_000), description: 'MS LEE Fund Transfer' };
    expect(bankLineTab(credit, new Set())).toBe('no-entry');
    expect(bankLineTab({ ...credit, receiptCandidates: [{
      id: 41, orNumber: '2990-DraftOR-2612-009', docNo: 'TC-SO-2612-001', customerName: 'MS LEE', amountSen: 100_000,
      paidAt: '2026-12-20', method: 'transfer', daysApart: 1, named: true,
    }] }, new Set())).toBe('to-choose');
  });
});
