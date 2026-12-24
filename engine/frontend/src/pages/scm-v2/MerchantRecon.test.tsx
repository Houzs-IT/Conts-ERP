import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import type { AcquirerSetup, SettlementRow } from './settlement-queries';

const MBB: AcquirerSetup = {
  code: 'MBB', display_name: 'MBB', statement_format: 'CSV', has_unique_ref: true,
  fee_method: 'stated', date_tolerance_days: 3, column_map: { date: 'Txn Date', gross: 'Gross' },
  transit_account_code: '326-0000', fee_account_code: '930-0000', bank_account_code: '310-0010',
  is_active: true, ready: true, autoMatchable: true,
};
const GHL: AcquirerSetup = { ...MBB, code: 'GHL', display_name: 'GHL', has_unique_ref: false, autoMatchable: false, dates_have_no_year: true, bank_account_code: null, bankReady: false };

const ROW: SettlementRow = {
  id: 7, line_no: 2, txn_date: '2026-08-03', ref: 'ZZ9',
  gross_sen: 100000, fee_sen: 1500, net_sen: 98500,
  bucket: 'NEEDS_CONFIRM', match_reason: 'amount+date', confirmed_at: null,
  posted_je_no: null, notes: null, linked: [],
  candidates: [
    { source: 'SOPAY', id: 'p1', docNo: 'SO-2608-001', paidOn: '2026-08-01', amountSen: 60000, approvalCode: 'A1', merchantProvider: null },
    { source: 'SOPAY', id: 'p2', docNo: 'SO-2608-002', paidOn: '2026-08-02', amountSen: 40000, approvalCode: null, merchantProvider: 'MBB' },
  ],
  comboHints: [['p1', 'p2']],
  clue: 'No single payment matches; 1 pair(s) of payments add up to this amount',
};

const DONE_ROW: SettlementRow = {
  ...ROW, id: 8, line_no: 1, ref: 'A1', bucket: 'MATCHED', match_reason: 'ref',
  confirmed_at: '2026-08-17T02:00:00Z', posted_je_no: 'JE-2608-0011',
  candidates: [], comboHints: [], clue: null,
};

const MATCHED_ROW: SettlementRow = {
  ...ROW, id: 9, line_no: 3, ref: '969745', bucket: 'MATCHED', match_reason: 'ref',
  confirmed_at: null, posted_je_no: null,
  linked: [{ settlement_row_id: 9, payment_source: 'SOPAY', payment_id: 'm4', doc_no: 'SO-2608-043', amount_sen: 258800 }],
  candidates: [], comboHints: [], clue: 'Reference 969745 matches SO-2608-043',
};

const SUGGESTED_ROW: SettlementRow = {
  ...ROW, id: 10, line_no: 4, ref: 'TYPO9', bucket: 'NEEDS_CONFIRM', match_reason: 'amount+date',
  gross_sen: 60000, fee_sen: 900, net_sen: 59100, linked: [], comboHints: [],
  candidates: [{ source: 'SOPAY', id: 'b3', docNo: 'SO-2608-050', paidOn: '2026-08-03', amountSen: 60000, approvalCode: '114220' }],
  suggested: [{ source: 'SOPAY', id: 'b3', docNo: 'SO-2608-050', paidOn: '2026-08-03', amountSen: 60000, approvalCode: '114220' }],
  clue: 'Reference TYPO9 matched nothing — SO-2608-050 is the only payment of this amount within 3 day(s). Check it and confirm.',
};

const confirmMutate = vi.fn();
const unconfirmMutate = vi.fn();
const confirmMatchedMutate = vi.fn();
const uploadMutateAsync = vi.fn();
const saveMutate = vi.fn();

const BATCH = {
  id: 1, acquirer_code: 'MBB', file_name: 'aug.csv', period_from: '2026-08-01', period_to: '2026-08-03',
  row_count: 2, gross_sen: 177700, fee_sen: 2600, net_sen: 175100, stated_net_sen: null,
  adjustment_sen: 0, adjustment_je_no: null, received_on: null, received_sen: 0,
  outstanding_sen: 175100, receipt_count: 0, confirmed_count: 1, open_count: 3,
  to_confirm_count: 1, to_choose_count: 1, no_record_count: 1,
  status: 'OPEN', uploaded_by: null, created_at: '',
};
let batchList: Array<Record<string, unknown>> = [BATCH];

const LONELY_ROW: SettlementRow = {
  id: 11, line_no: 9, txn_date: '2026-06-02', ref: '615318040666',
  gross_sen: 286500, fee_sen: 11460, net_sen: 275040,
  bucket: 'UNMATCHED', match_reason: null, confirmed_at: null,
  posted_je_no: null, notes: null, linked: [], candidates: [], comboHints: [], clue: null,
};
const findResults = [
  { source: 'SOPAY' as const, id: 'f1', docNo: '2990-SO-2606-011', customerName: 'Chou Mun Yee', paidOn: '2026-06-14', amountSen: 286500, approvalCode: '005751', merchantProvider: null, possible: true, method: 'installment' },
  { source: 'SOPAY' as const, id: 'f2', docNo: '2990-SO-2606-013', customerName: 'Tan Ah Kow', paidOn: '2026-06-14', amountSen: 336500, approvalCode: '009577', merchantProvider: null, possible: false, method: 'installment' },
];
const setBatchList = (b: Array<Record<string, unknown>>) => { batchList = b; };

vi.mock('./settlement-queries', () => ({
  useAcquirerSetup: () => ({ data: { acquirers: [MBB, GHL], bankAccounts: [{ account_code: '310-0010', account_name: 'Bank — Maybank Current' }] }, isLoading: false }),
  useSaveAcquirerSetup: () => ({ mutate: saveMutate, isPending: false }),
  useSettlementBatches: () => ({ data: { batches: batchList }, isLoading: false }),
  useSettlementBatch: () => ({
    data: {
      batch: {
        id: 1, acquirer_code: 'MBB', net_sen: 175100, stated_net_sen: null,
        adjustment_sen: 0, adjustment_je_no: null, received_on: null,
        received_sen: 60000, outstanding_sen: 115100,
        receipts: [{ id: 9, received_on: '2026-08-05', amount_sen: 60000, bank_ref: null, note: null, je_no: 'JE-2608-0007', created_by: 'Ah Chew' }],
      },
      acquirer: { code: 'MBB', hasUniqueRef: true, dateToleranceDays: 3 },
      buckets: { MATCHED: 1, NEEDS_CONFIRM: 1, UNMATCHED: 0, IGNORED: 0 },
      rows: [ROW, MATCHED_ROW, SUGGESTED_ROW, DONE_ROW, LONELY_ROW],
      refreshedLinks: [{ settlementRowId: 2, paymentSource: 'SOPAY', paymentId: 'p7', docNo: 'SO-2608-777', fromSen: 305300, toSen: 305200 }],
    },
    isLoading: false,
  }),
  useUploadStatement: () => ({ mutateAsync: uploadMutateAsync, isPending: false }),
  useConfirmSettlementRow: () => ({ mutate: confirmMutate, isPending: false, isError: false, error: null }),
  useUnconfirmSettlementRow: () => ({ mutate: unconfirmMutate, isPending: false }),
  useConfirmMatched: () => ({ mutate: confirmMatchedMutate, isPending: false, data: null }),
  useIgnoreSettlementRow: () => ({ mutate: vi.fn(), isPending: false }),
  useFindPayments: (rowId: number | null, q: string) => ({
    data: rowId == null ? undefined : { q, payments: findResults.filter((p) => q === '' || p.docNo.includes(q) || p.customerName.toLowerCase().includes(q.toLowerCase())) },
    isLoading: false, isError: false, error: null,
  }),
  useSettlementWatchlist: () => ({ data: { from: '2026-05-18', to: '2026-08-16', clean: false, arrivedNotRecorded: [], recordedNotArrived: [
    { source: 'SOPAY', id: 'w1', acquirerCode: 'MBB', docNo: 'SO-2607-088', paidOn: '2026-07-18', amountSen: 35000, approvalCode: 'A0900', ageDays: 29, salespersonName: 'Kah Wai' },
    { source: 'SOPAY', id: 'w2', acquirerCode: null, docNo: 'SO-2606-013', paidOn: '2026-06-14', amountSen: 336500, approvalCode: '009577', ageDays: 63 },
  ] }, isLoading: false }),
}));

vi.mock('./PayoutAdviceTab', () => ({ PayoutAdviceTab: () => <div>payment advice tab</div> }));

import { MerchantRecon } from './MerchantRecon';
import { refusalText } from './settlement-ui';

const draw = () => render(<MemoryRouter><MerchantRecon /></MemoryRouter>);

describe("refusalText — the server's sentence must reach the operator", () => {
  test('prefers the raw body over the humanised message', () => {
    const err = Object.assign(new Error("Some of the details weren't accepted."), {
      status: 400,
      body: JSON.stringify({ error: 'unreadable_statement', message: 'Not a MBB statement — no Txn Date heading. The file has: Invoice No, Customer' }),
    });
    expect(refusalText(err, 'fallback')).toMatch(/no Txn Date heading/);
  });

  test('falls back to the humanised message, then to the caller default', () => {
    expect(refusalText(new Error('plain failure'), 'fallback')).toBe('plain failure');
    expect(refusalText(Object.assign(new Error(''), { body: 'not json' }), 'fallback')).toBe('fallback');
    expect(refusalText(null, 'fallback')).toBe('fallback');
  });
});

describe('the tab strip', () => {
  test('carries the payment advice beside the reports, and opens on the reports', () => {
    draw();
    expect(screen.queryByText('payment advice tab')).toBeNull();
    fireEvent.click(screen.getByText('Payment advice'));
    expect(screen.getByText('payment advice tab')).toBeTruthy();
  });
});

describe('the reconcile tab', () => {
  test('an acquirer with no unique reference is called out before anything is uploaded', () => {
    draw();
    fireEvent.change(screen.getByLabelText('Acquirer'), { target: { value: 'GHL' } });
    expect(screen.getByText(/sends no unique reference/)).toBeTruthy();
  });

  test('several reports can be picked at once', () => {
    draw();
    expect(screen.getByLabelText('Statement files').hasAttribute('multiple')).toBe(true);
  });

  test('uploading lands on what the upload found, across every file', async () => {
    uploadMutateAsync.mockResolvedValue({
      batchId: 1, rows: 2, skippedLines: 0, statedNetSen: null, adjustmentSen: 0,
      grossSen: 177700, feeSen: 2600, netSen: 175100,
      periodFrom: '2026-08-01', periodTo: '2026-08-03',
      buckets: { MATCHED: 1, NEEDS_CONFIRM: 1, UNMATCHED: 1, IGNORED: 0 },
      alreadyOnReport: 1,
      alreadyOnReportDetail: [{ lineNo: 1, txnDate: '2026-08-01', ref: 'A1', grossSen: 100000, batchId: 7, fileName: '027012896718_EP41_713_20260801.CSV', lineNoThere: 1 }],
    });
    draw();
    fireEvent.change(screen.getByLabelText('Acquirer'), { target: { value: 'MBB' } });
    const picker = screen.getByLabelText('Statement files');
    const file = new File(['Txn Date,Gross'], 'aug.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('Txn Date,Gross') });
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() => expect((screen.getByText(/^Upload merchant report/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText(/^Upload merchant report/));

    await waitFor(() => expect(screen.getByText(/report read/)).toBeTruthy());
    expect(screen.getByText(/1 line\(s\) already on 027012896718_EP41_713_20260801\.CSV left out/)).toBeTruthy();
    expect(screen.getByText(/the bank pays a card transaction once/)).toBeTruthy();
    expect(screen.getAllByText('matched by reference').length).toBeGreaterThan(0);
    expect(screen.getByText('to check by hand')).toBeTruthy();
    expect(screen.getAllByText('no sale in the ERP').length).toBeGreaterThan(0);
    expect(screen.getByText('What the merchant reported')).toBeTruthy();
    expect(screen.getByText('The sale it paid for')).toBeTruthy();
    expect(screen.getByText('SO-2608-043')).toBeTruthy();
    expect(screen.getByText(/Confirm all 1 matched/)).toBeTruthy();
  });

  test('the landing shows only what is not matched yet, from both sides', () => {
    draw();
    expect(screen.getAllByText('What the merchant reported').length).toBeGreaterThan(0);
    expect(screen.getByText('SO-2608-043')).toBeTruthy();
    expect(screen.getByText('Reconcile')).toBeTruthy();
    expect(screen.queryByText('JE-2608-0011')).toBeNull();
    expect(screen.getByText('Card payments no merchant report has reported yet (2)')).toBeTruthy();
    expect(screen.getByText('SO-2607-088')).toBeTruthy();
    expect(screen.getByText('A0900')).toBeTruthy();
  });

  test('a payment keyed in without a bank is one row, marked 未标, and counted once', () => {
    draw();
    expect(screen.getByText('Untagged')).toBeTruthy();
    expect(screen.getByText('SO-2606-013')).toBeTruthy();
    expect(screen.getByText(/RM 3,715\.00 in total/)).toBeTruthy();
    expect(screen.getByText(/1 keyed in without a bank/)).toBeTruthy();
  });

  test('the statement month is asked only of the acquirer whose file has no year', () => {
    draw();
    expect(screen.queryByLabelText('Statement month')).toBeNull();

    fireEvent.change(screen.getByLabelText('Acquirer'), { target: { value: 'GHL' } });
    expect(screen.getByLabelText('Statement month')).toBeTruthy();
    expect(screen.getByText(/GHL dates its lines like/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Acquirer'), { target: { value: 'MBB' } });
    expect(screen.queryByLabelText('Statement month')).toBeNull();
  });

  test('the upload form does not ask when the money arrived', () => {
    draw();
    expect(screen.queryByLabelText('Money reached the bank on')).toBeNull();
  });

  test('a matched line says it once, and is not called a decision', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    fireEvent.click(screen.getByLabelText('Show lines already decided'));
    expect(screen.getAllByText(/still to decide/)).toHaveLength(1);
    expect(screen.getByText(/1 matched, waiting for you to confirm/)).toBeTruthy();
    expect(screen.getByText(/opens for this report once every line is done/)).toBeTruthy();
    expect(screen.getByText('No single payment matches; 1 pair(s) of payments add up to this amount')).toBeTruthy();
    expect(screen.getByText(/Matched to/)).toBeTruthy();
    expect(screen.queryByText('Reference 969745 matches SO-2608-043')).toBeNull();
  });

  test('a payment corrected after the upload is read back as the report opens, and named (docs/bugs/0833)', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    const note = screen.getByTestId('refreshed-links');
    expect(note.textContent).toContain('1 link refreshed');
    expect(note.textContent).toContain('SO-2608-777');
    expect(note.textContent).toContain('3,052.00');
  });

  test('a report opens on the lines still to decide, with its clue and candidates', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    expect(screen.getByText('1 matched, waiting for you to confirm · 3 still to decide')).toBeTruthy();
    expect(screen.getByText(/pair\(s\) of payments add up/)).toBeTruthy();
    expect(screen.getByText('SO-2608-001')).toBeTruthy();
    expect(screen.queryByLabelText('Statement files')).toBeNull();
    expect(screen.getByText('1 done · 0 set aside')).toBeTruthy();
    expect(screen.queryByText(/JE-2608-0011/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Show lines already decided'));
    expect(screen.getByText(/done · JE-2608-0011/)).toBeTruthy();
    fireEvent.click(screen.getByTitle(/Take this line back out of the ledger/));
    expect(unconfirmMutate).toHaveBeenCalledWith(8, expect.anything());
  });

  test('an untagged payment says so where it is claimed', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    expect(screen.getAllByText('Untagged merchant')).toHaveLength(1);
    const cell = screen.getByText(/SO-2608-001/).closest('td') as HTMLElement;
    expect(cell.textContent).toContain('Untagged merchant');
    const tagged = screen.getByText(/SO-2608-002/).closest('td') as HTMLElement;
    expect(tagged.textContent).not.toContain('Untagged merchant');
  });

  test('the system best guess arrives already ticked, ready to confirm', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    expect((screen.getByLabelText('Select SO-2608-050') as HTMLInputElement).checked).toBe(true);
    const confirms = screen.getAllByText('Confirm and post') as HTMLButtonElement[];
    expect(confirms.some((b) => !b.disabled)).toBe(true);
  });

  test('a part-selection cannot be confirmed; the pair that adds up can', () => {
    draw();
    fireEvent.click(screen.getByText('Reconcile'));
    const line = screen.getByLabelText('Select SO-2608-001').closest('section') as HTMLElement;
    const button = () => within(line).getByText('Confirm and post') as HTMLButtonElement;
    expect(button().disabled).toBe(true);

    fireEvent.click(screen.getByLabelText('Select SO-2608-001'));
    expect(within(line).getByText(/Selected RM 600\.00 of RM 1,000\.00/)).toBeTruthy();
    expect(button().disabled).toBe(true);

    fireEvent.click(screen.getByLabelText('Select SO-2608-002'));
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    expect(confirmMutate).toHaveBeenCalledWith(expect.objectContaining({
      rowId: 7,
      payments: [
        expect.objectContaining({ id: 'p1', amountSen: 60000 }),
        expect.objectContaining({ id: 'p2', amountSen: 40000 }),
      ],
    }));
  });
});

describe('confirming a pile of reports', () => {
  test('the work list offers one press for every matched line, and says what it leaves alone', () => {
    confirmMatchedMutate.mockClear();
    draw();

    const button = screen.getByText(/Confirm all 1 matched, across 1 report/);
    expect(screen.getByText(/the 2 line\(s\) needing you are left alone/)).toBeTruthy();

    fireEvent.click(button);
    expect(confirmMatchedMutate).toHaveBeenCalledTimes(1);
    expect(confirmMatchedMutate.mock.calls[0]![0]).toBe(1);
  });

  test('it reports what got through, per report, rather than failing the pile', () => {
    confirmMatchedMutate.mockImplementation((_id, opts) => {
      opts.onSuccess({ confirmed: 4, failed: [{ rowId: 9, reason: 'no_account' }] });
    });
    draw();

    fireEvent.click(screen.getByText(/Confirm all 1 matched, across 1 report/));
    expect(screen.getByText(/Posted 4\./)).toBeTruthy();
    expect(screen.getByText(/1 could not be/)).toBeTruthy();
    confirmMatchedMutate.mockReset();
  });
});

describe('when every line is decided', () => {
  const uploadOneFile = async () => {
    uploadMutateAsync.mockResolvedValue({
      batchId: 1, rows: 2, skippedLines: 0, statedNetSen: null, adjustmentSen: 0,
      grossSen: 177700, feeSen: 2600, netSen: 175100,
      periodFrom: '2026-08-01', periodTo: '2026-08-03',
      buckets: { MATCHED: 1, NEEDS_CONFIRM: 0, UNMATCHED: 0, IGNORED: 0 },
    });
    draw();
    fireEvent.change(screen.getByLabelText('Acquirer'), { target: { value: 'MBB' } });
    const file = new File(['Txn Date,Gross'], 'aug.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('Txn Date,Gross') });
    fireEvent.change(screen.getByLabelText('Statement files'), { target: { files: [file] } });
    await waitFor(() => expect((screen.getByText(/^Upload merchant report/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText(/^Upload merchant report/));
    await waitFor(() => expect(screen.getByText(/report read/)).toBeTruthy());
  };

  test('the upload summary hands over to the bank instead of offering more work', async () => {
    setBatchList([{ ...BATCH, open_count: 0, confirmed_count: 4, to_confirm_count: 0, to_choose_count: 0, no_record_count: 0 }]);
    await uploadOneFile();

    expect(screen.getByText(/Merchant reconciliation done/)).toBeTruthy();
    expect(screen.getByText(/4 lines across 1 report, every one matched and booked/)).toBeTruthy();
    expect(screen.queryByText(/Confirm all/)).toBeNull();
    expect(screen.queryByText('ready to confirm')).toBeNull();
    expect(screen.queryByText('The sale it paid for')).toBeNull();
    expect(screen.queryByText('SO-2608-043')).toBeNull();
    fireEvent.click(screen.getByText('Show what was posted'));
    expect(screen.getByText('SO-2608-043')).toBeTruthy();
    expect(screen.getByText(/JE-2608-0011/)).toBeTruthy();
    const panel = screen.getByText(/Merchant reconciliation done/).parentElement as HTMLElement;
    expect(within(panel).getByText(/Still to come: RM 1,751\.00 from MBB/)).toBeTruthy();
    expect(within(panel).getByText(/Bank statement reconciliation/).closest('a')?.getAttribute('href'))
      .toBe('/scm/bank-recon');

    setBatchList([BATCH]);
  });

  test('with the payout already banked it says so, and offers nothing further', async () => {
    setBatchList([{ ...BATCH, open_count: 0, confirmed_count: 4, to_confirm_count: 0, to_choose_count: 0, no_record_count: 0, received_sen: 175100, outstanding_sen: 0 }]);
    await uploadOneFile();

    expect(screen.getByText(/The payouts are in the bank too/)).toBeTruthy();
    expect(screen.queryByText(/Still to come/)).toBeNull();

    setBatchList([BATCH]);
  });
});

describe('the two bands', () => {
  test('every fact has its own column, on the side it came from', () => {
    draw();
    expect(screen.getAllByText('What the merchant reported').length).toBeGreaterThan(0);
    expect(screen.getAllByText('The sale it paid for').length).toBeGreaterThan(0);
    for (const h of ['Date', 'Reference', 'Gross', 'Fee', 'Net', 'Document', 'Customer', 'Paid on', 'Approval', 'Amount']) {
      expect(screen.getAllByText(h).length, h).toBeGreaterThan(0);
    }
  });

  test('a matched line puts the merchant half and the ERP half in their own cells', () => {
    draw();
    const row = screen.getByText('969745').closest('tr') as HTMLElement;
    const cells = [...row.querySelectorAll('td')].map((td) => td.textContent);
    expect(cells).toContain('969745');
    expect(cells).toContain('SO-2608-043');
  });

  test('a suggested sale fills the same columns as a confirmed one', () => {
    draw();
    const row = screen.getByText('TYPO9').closest('tr') as HTMLElement;
    const cells = [...row.querySelectorAll('td')].map((td) => td.textContent);
    expect(cells).toContain('SO-2608-050');
    expect(cells).toContain('114220');
    expect(cells).toContain('2026-08-03');
  });
});

describe('inside one report', () => {
  const open = () => { draw(); fireEvent.click(screen.getByText('Reconcile')); };

  test('a matched line is a table row, not a card', () => {
    open();
    const row = screen.getByText('969745').closest('tr') as HTMLElement;
    expect(row).toBeTruthy();
    expect(within(row).getByText('SO-2608-043')).toBeTruthy();
    expect(within(row).getByText(/the button above books it/)).toBeTruthy();
    expect(within(row).queryByText('Confirm and post')).toBeNull();
  });

  test('a line that needs choosing keeps its card', () => {
    open();
    const card = screen.getByLabelText('Select SO-2608-001').closest('section') as HTMLElement;
    expect(card).toBeTruthy();
    expect(within(card).getByText('Confirm and post')).toBeTruthy();
  });

  test('the "set aside" explanation is said once', () => {
    open();
    expect(screen.getAllByText(/just moves a line out of the working list/)).toHaveLength(1);
  });
});

describe('finding the sale the window could not offer', () => {
  const open = () => { draw(); fireEvent.click(screen.getByText('Reconcile')); };
  const lonely = () => screen.getByText('615318040666').closest('section') as HTMLElement;

  test('a line with no candidate offers the search instead of a dead end', () => {
    open();
    const card = lonely();
    expect(within(card).getByText(/find it below/)).toBeTruthy();
    expect(within(card).queryByText('Confirm and post')).toBeNull();
    fireEvent.click(within(card).getByText('Find the sale'));
    expect(within(card).getByLabelText('Find the sale')).toBeTruthy();
  });

  test('the exact gross is marked possible, and the rest is still offered', () => {
    open();
    const card = lonely();
    fireEvent.click(within(card).getByText('Find the sale'));
    const hit = within(card).getByLabelText('Select 2990-SO-2606-011').closest('tr') as HTMLElement;
    expect(within(hit).getByText('possible')).toBeTruthy();
    expect(within(hit).getByText('Chou Mun Yee')).toBeTruthy();
    expect(within(hit).getByText('Untagged merchant')).toBeTruthy();
    const other = within(card).getByLabelText('Select 2990-SO-2606-013').closest('tr') as HTMLElement;
    expect(within(other).queryByText('possible')).toBeNull();
  });

  test('ticking the found sale confirms it with what the server will read back', () => {
    open();
    const card = lonely();
    fireEvent.click(within(card).getByText('Find the sale'));
    fireEvent.click(within(card).getByLabelText('Select 2990-SO-2606-011'));
    expect(within(card).getByText(/Selected RM 2,865\.00 of RM 2,865\.00/)).toBeTruthy();
    const go = within(card).getByText('Confirm and post') as HTMLButtonElement;
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    expect(confirmMutate).toHaveBeenCalledWith({
      rowId: 11, matchReason: 'manual',
      payments: [{ source: 'SOPAY', id: 'f1', docNo: '2990-SO-2606-011', amountSen: 286500 }],
    });
  });

  test('a found sale that does not add up cannot be confirmed', () => {
    open();
    const card = lonely();
    fireEvent.click(within(card).getByText('Find the sale'));
    fireEvent.click(within(card).getByLabelText('Select 2990-SO-2606-013'));
    expect((within(card).getByText('Confirm and post') as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).getByText(/RM 500\.00 out/)).toBeTruthy();
  });

  test('a line that already has candidates can still look further', () => {
    open();
    const card = screen.getByLabelText('Select SO-2608-001').closest('section') as HTMLElement;
    fireEvent.click(within(card).getByText('Find the sale'));
    expect(within(card).getByLabelText('Find the sale')).toBeTruthy();
  });
});

describe('the watchlist names the salesperson', () => {
  test('a payment shows who sold it, and a dash when nobody is named', () => {
    draw();
    const w1 = screen.getByText('SO-2607-088').closest('tr') as HTMLElement;
    expect(within(w1).getByText('Kah Wai')).toBeTruthy();
    const w2 = screen.getByText('SO-2606-013').closest('tr') as HTMLElement;
    expect(within(w2).getByText('—')).toBeTruthy();
  });
});
