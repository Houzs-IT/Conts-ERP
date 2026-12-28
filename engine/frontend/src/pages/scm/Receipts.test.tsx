/* Receipts — the page contract (owner 2026-09-03): one month-windowed list of
   GENERAL + DEBTOR + CUSTOMER money-in; general receipts raise here (录入即
   过账, payer typed free) and void by reversal. The server half is
   backend/tests/receipts.test.ts. */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';

const createAsync = vi.fn(async (_b: unknown) => ({ ok: true, receipt: { receiptNumber: 'HC-OR-2609-001', totalSen: 88800 } }));
const voidAsync = vi.fn(async (_id: unknown) => ({ ok: true }));
const updateAsync = vi.fn(async (_b: unknown) => ({ ok: true, reposted: true, jeNo: 'JE-2608-009', receipt: { receiptNumber: 'HC-OR-2609-001', totalSen: 88800, receiptDate: '2026-08-28' } }));

/* ONE stable object, as react-query would hand back — a fresh literal per
   render would re-fire the seeding effect forever. */
const DETAIL_G1 = {
  receipt: { id: 'g1', receipt_number: 'HC-OR-2609-001', payer_name: 'ALLIANZ INSURANCE', receipt_date: '2026-09-03', bank_account_code: '310-0010', total_sen: 88800, status: 'POSTED', notes: null },
  lines: [{ id: 'l1', line_no: 1, description: '车险赔偿', credit_account_code: '700-0000', amount_sen: 88800, department: 'shared' }],
};
/* Which month the page asked the list for — undefined = every month. */
const receiptsAsked: Array<string | undefined> = [];
const LIST = { month: null, receipts: [
  { kind: 'GENERAL', id: 'g1', number: 'HC-OR-2609-001', date: '2026-09-03', payer: 'ALLIANZ INSURANCE', moneyAccount: '310-0010', totalSen: 88800, status: 'POSTED' },
  { kind: 'DEBTOR', id: 'dr1', number: 'HC-ODR-2609-001', date: '2026-09-02', payer: 'AHMAD BIN ALI', moneyAccount: '310-0010', totalSen: 20000, status: 'POSTED', debtorId: 'd1' },
  /* A customer row is an official receipt (backend conts/customer-money.ts): its number, the customer, the status words. */
  { kind: 'CUSTOMER', id: 'or-5', number: 'HCDraftOR-2609-002', date: '2026-09-01', payer: 'TAN MEI LING', moneyAccount: 'EDC', totalSen: 350000, status: 'WAITING_CONFIRM', statusLabel: 'Received - waiting for finance to confirm', paymentSource: 'SOPAY', docNo: 'HC-SO-2609-004', soDocNo: 'HC-SO-2609-004', invoiceId: null },
] };
/* The sub-departments a line names (SOP 1.1; chew 4 Nov 2026): one built-in row per department. */
vi.mock('../../conts/subDepartmentQueries', () => ({
  useSubDepartments: () => ({ data: { subDepartments: [
    { id: 's-gen', department: 'rental', name: 'Rental (general)', fixedKey: 'rental_general', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-dc', department: 'supply', name: 'Renovation (Dream Crafter)', fixedKey: 'dreamcrafter', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-co', department: 'shared', name: 'Company', fixedKey: 'company', staffDepartmentId: null, active: true, sort: 10 },
  ] } }),
}));
vi.mock("../../conts/Pickers", () => ({
  ProjectPicker: () => null,
  UnitPicker: ({ value, onChange, ariaLabel }: { value: string | null; onChange: (v: string | null) => void; ariaLabel: string }) => <input aria-label={ariaLabel} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />,
}));
/* The unit list, with the contracts a line's note goes by (conts/UnitMoneyNote.tsx): u-let is let by the month. */
vi.mock('../../conts/projectLimitQueries', () => ({
  useUnitOptions: () => ({ data: { units: [{ id: 'u-let', building: 'MAPLE', unitNumber: 'Z-12-03', contracts: [{ kind: 'let', startsOn: '2026-01-01', endsOn: null, current: true }] }] } }),
}));
vi.mock('../../components/doc-attachments/DocAttachments', () => ({ DocAttachments: () => null, LineFilesButton: () => null })); // has its own tests and API check
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  /* The real pure helpers stay (postableAccounts — docs/bugs/0693); only the hooks are stubbed. */
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  useReceiptDetail: (id: string | null) => ({ data: id === 'g1' ? DETAIL_G1 : undefined, isLoading: false }),
  useUpdateReceipt: () => ({ mutateAsync: updateAsync, isPending: false }),
  isControlSpecial: (s: string | null | undefined) => s === 'SDC' || s === 'SCC' || s === 'SBS',
  useAccounts: () => ({ data: { accounts: [
    { account_code: '310-0010', account_name: 'MAYBANK', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true },
    { account_code: '700-0000', account_name: 'Other Income', account_type: 'INCOME', parent_code: null, is_active: true, acc_money: false },
    { account_code: '471-0000', account_name: 'RENTAL RECEIVED IN ADVANCE', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false },
    { account_code: '550-0060', account_name: 'LONG TERM INCOME', account_type: 'INCOME', parent_code: null, is_active: true, acc_money: false },
  ] }, isLoading: false }),
  useReceipts: (month?: string) => { receiptsAsked.push(month); return { data: LIST, isLoading: false }; },
  useCreateReceipt: () => ({ mutateAsync: createAsync, isPending: false }),
  useVoidReceipt: () => ({ mutateAsync: voidAsync, isPending: false }),
  /* The Other Debtor door (owner 2026-09-08): the registry, one debtor's open
     bills, and the raise-and-post mutation. */
  useOtherDebtors: () => ({ data: { debtors: [
    { id: 'd1', name: 'AHMAD BIN ALI', phone: null, notes: null, is_active: true, outstanding_sen: 30000 },
    { id: 'd2', name: 'OLD DEBTOR', phone: null, notes: null, is_active: false, outstanding_sen: 0 },
  ] }, isLoading: false }),
  useDebtorDetail: (id: string | null) => ({ data: id === 'd1' ? DETAIL_D1 : undefined, isLoading: false }),
  useCreateDebtorReceipt: () => ({ mutateAsync: debtorReceiptAsync, isPending: false }),
}));
const debtorReceiptAsync = vi.fn(async (_b: unknown) => ({ ok: true, posted: true, jeNo: 'HC-JE-2609-0007', receipt: { id: 'dr9', receiptNumber: 'HC-ODR-2609-002', totalSen: 30000 } }));
const DETAIL_D1 = {
  debtor: { id: 'd1', name: 'AHMAD BIN ALI', phone: null, notes: null, is_active: true, outstanding_sen: 30000 },
  bills: [
    { id: 'b1', bill_number: 'HC-ODB-2609-001', bill_date: '2026-09-01', total_sen: 50000, received_sen: 20000, status: 'POSTED', notes: null },
    { id: 'b0', bill_number: 'HC-ODB-2608-009', bill_date: '2026-08-20', total_sen: 10000, received_sen: 10000, status: 'PAID', notes: null },
  ],
  receipts: [],
};
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));
/* The official receipt print (chew, 4 Dec 2026): the detail read and the PDF are faked; what the page hands over is checked. */
const { printFn, fetchFn } = vi.hoisted(() => ({ printFn: vi.fn(async () => {}), fetchFn: vi.fn() }));
vi.mock('../../vendor/scm/lib/general-receipt-pdf', () => ({ generateGeneralReceiptPdf: printFn }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  authedFetch: fetchFn,
}));
const confirmFn = vi.fn(async (_a: unknown) => true);
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => confirmFn }));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));

import { Receipts, customerRowLink } from './Receipts';
import { WAITING_FOR_FINANCE, receiptStatusWords } from '../../conts/customerMoneyWords';

const draw = () => render(<MemoryRouter><Receipts /></MemoryRouter>);

describe('the unified money-in list', () => {
  test('three kinds share the table, the month total sums the live rows, links go to the source pages', () => {
    draw();
    expect(screen.getByText('Receipt')).toBeTruthy();
    expect(screen.getByText('Other Debtor')).toBeTruthy();
    expect(screen.getByText('Customer')).toBeTruthy();
    /* 888.00 + 200.00 + 3,500.00 */
    expect(screen.getByText('RM 4,588.00')).toBeTruthy();
    /* The customer row shows its receipt number and opens the order the money is for. */
    expect(screen.getByText('HCDraftOR-2609-002').closest('a')!.getAttribute('href')).toBe('/scm/sales-orders/HC-SO-2609-004');
    expect(screen.getByText('HC-ODR-2609-001').closest('a')!.getAttribute('href')).toBe('/scm/other-debtors');
  });

  /* W5-36: this list said "Received" where Official receipts said "Draft" for the same money, and named no customer. */
  test('a customer payment says who paid and "Received - waiting for finance to confirm", the words Official receipts uses', () => {
    draw();
    const row = screen.getByText('HCDraftOR-2609-002').closest('tr')!;
    expect(row.textContent).toContain('TAN MEI LING');
    expect(row.textContent).toContain(WAITING_FOR_FINANCE);
    expect(row.textContent).not.toMatch(/Customer payment|Customer deposit/);
    expect(receiptStatusWords('DRAFT')).toBe(WAITING_FOR_FINANCE);
    expect(receiptStatusWords('FORMAL')).toBe('Confirmed');
  });

  test('a payment on an invoice opens its order, or the invoice when it names none; with neither it is plain text', () => {
    const row = { kind: 'CUSTOMER' as const, id: 'or-9', number: 'TCDraftOR-2611-005', date: '2026-11-11', payer: 'MS LEE', moneyAccount: 'transfer', totalSen: 86_400, status: 'WAITING_CONFIRM' };
    expect(customerRowLink({ ...row, soDocNo: 'TC-SO-1', invoiceId: 'si-9' })).toBe('/scm/sales-orders/TC-SO-1');
    expect(customerRowLink({ ...row, soDocNo: null, invoiceId: 'si-9' })).toBe('/scm/sales-invoices/si-9');
    expect(customerRowLink({ ...row, soDocNo: null, invoiceId: null })).toBeNull();
  });

  /* 月份只是筛选 (owner 2026-09-08): the page opens on every month; picking one
     narrows the list, and "All months" widens it again. */
  test('opens on every month; the month field filters and can be cleared', () => {
    receiptsAsked.length = 0;
    draw();
    expect(receiptsAsked[0]).toBeUndefined();
    expect((screen.getByLabelText('Month') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('All months')).toBeNull();
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-09' } });
    expect(receiptsAsked.at(-1)).toBe('2026-09');
    fireEvent.click(screen.getByText('All months'));
    expect(receiptsAsked.at(-1)).toBeUndefined();
  });

  /* 不可能链接起来吗? … receipt 页我也希望这样 → 用这个方式 (owner 2026-09-08):
     an Other Debtor's money is received from THIS New receipt — pick the
     debtor, tick the bill, Post — and it books at once through the debtor
     module's own route with postNow. */
  test('an Other Debtor\'s money is received here: the debtor\'s open bills, tick in full, Post books it in one call', async () => {
    debtorReceiptAsync.mockClear();
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New receipt'));
    fireEvent.click(screen.getByRole('radio', { name: 'Other Debtor' }));
    expect(screen.getByText('New receipt — other debtor — posts when saved')).toBeTruthy();
    expect(screen.getByText('Pick the debtor to list what they still owe.')).toBeTruthy();
    /* The registry: active debtors only, what each still owes beside the name. */
    const debtor = screen.getByLabelText('Debtor') as HTMLSelectElement;
    expect([...debtor.options].map((o) => o.textContent)).toEqual(['— pick the debtor —', 'AHMAD BIN ALI — owes RM 300.00']);
    fireEvent.change(debtor, { target: { value: 'd1' } });
    /* Only the bill with money outstanding is offered; the paid one is not. */
    expect(screen.getByText('HC-ODB-2609-001')).toBeTruthy();
    expect(screen.queryByText('HC-ODB-2608-009')).toBeNull();
    fireEvent.click(screen.getByLabelText('Collect HC-ODB-2609-001 in full'));
    expect(screen.getByText('Total RM 300.00')).toBeTruthy();
    fireEvent.focus(screen.getByLabelText(/Received into/));
    fireEvent.mouseDown(screen.getByText('310-0010 · MAYBANK'));
    fireEvent.click(screen.getByText('Post receipt'));
    await waitFor(() => expect(debtorReceiptAsync).toHaveBeenCalledTimes(1));
    expect(debtorReceiptAsync.mock.calls[0]![0]).toMatchObject({
      debtorId: 'd1', bankAccountCode: '310-0010', postNow: true,
      allocations: [{ billId: 'b1', amountSen: 30000 }],
    });
    expect(createAsync).not.toHaveBeenCalled();
    /* The pop-out closes on the post. */
    await waitFor(() => expect(screen.queryByText(/posts when saved/)).toBeNull());
  });

  test('a general receipt raises with its own date, typed payer, picked bank and free-pick lines', async () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New receipt'));
    /* The date is the receipt's own (owner 2026-09-07: 没办法输入日期) —
       typed year-first, sent ISO; the number's month follows it server-side. */
    const date = screen.getByLabelText('Receipt date') as HTMLInputElement;
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: '02092026' } });
    fireEvent.blur(date);
    expect(date.value).toBe('02/09/2026');
    fireEvent.change(screen.getByLabelText(/Received from/), { target: { value: 'ALLIANZ INSURANCE' } });
    const combos = screen.getAllByRole('combobox');
    fireEvent.focus(combos[0]!); // Received into — money only
    fireEvent.mouseDown(screen.getByText('310-0010 · MAYBANK'));
    fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: '车险赔偿' } });
    fireEvent.focus(screen.getAllByRole('combobox')[1]!);
    fireEvent.mouseDown(screen.getByText('700-0000 · Other Income'));
    /* MoneyInput commits on blur and re-dresses at rest (1,800.00 style). */
    const amount = screen.getByLabelText('line 1 amount') as HTMLInputElement;
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '888' } });
    fireEvent.blur(amount);
    expect(amount.value).toBe('888.00');
    /* Conts: each line's department (finance phase 1, spec 3.5) — Post waits for it. */
    fireEvent.click(screen.getByText('Post receipt'));
    expect(screen.getByRole('alert').textContent).toBe('Line 1: choose a department.');
    expect(createAsync).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-gen' } });
    fireEvent.click(screen.getByText('Post receipt'));
    await waitFor(() => expect(createAsync).toHaveBeenCalledWith({
      payerName: 'ALLIANZ INSURANCE',
      receiptDate: '2026-09-02',
      bankAccountCode: '310-0010',
      lines: [{ description: '车险赔偿', creditAccountCode: '700-0000', amountSen: 88800, department: 'rental', subDepartmentId: 's-gen' }],
      idempotencyKey: expect.any(String),
    }));
  });

  test('a wrong line is named by its place on screen, a blank line above it left alone, and its box is marked', () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New receipt'));
    fireEvent.change(screen.getByLabelText(/Received from/), { target: { value: 'ALLIANZ INSURANCE' } });
    fireEvent.focus(screen.getAllByRole('combobox')[0] as HTMLElement);
    fireEvent.mouseDown(screen.getByText('310-0010 · MAYBANK'));
    fireEvent.click(screen.getByRole('button', { name: 'Line' }));
    const amount = screen.getByLabelText('line 2 amount');
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '888' } });
    fireEvent.blur(amount);
    fireEvent.change(screen.getByLabelText('Line 2 department'), { target: { value: 's-gen' } });
    fireEvent.click(screen.getByText('Post receipt'));

    expect(screen.getByRole('alert').textContent).toBe('Line 2: choose an account.');
    const wrongAccount = amount.closest('[data-line]')?.querySelector('[data-field="account"] input');
    expect(wrongAccount?.getAttribute('aria-invalid')).toBe('true');
    expect(createAsync).not.toHaveBeenCalled();
  });

  /* The server puts it there (backend conts/unit-money.ts, conts/receipt-rents.ts); the form says so first. */
  test('a long-term tenant\'s rent says the month it is income in, as its description is typed', () => {
    draw();
    fireEvent.click(screen.getByText('New receipt'));
    const date = screen.getByLabelText('Receipt date') as HTMLInputElement;
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: '28112026' } });
    fireEvent.blur(date);
    fireEvent.focus(screen.getAllByRole('combobox')[1]!);
    fireEvent.mouseDown(screen.getByText('550-0060 · LONG TERM INCOME'));
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-gen' } });
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'u-let' } });
    expect(screen.getByRole('note').textContent).toMatch(/^Income in Nov 2026, the month it came in\./);
    fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: 'ROOM 3 RENTAL DEC26' } });
    expect(screen.getByRole('note').textContent).toBe('Kept on 471-0000 RENTAL RECEIVED IN ADVANCE: income in Dec 2026.');
    /* No unit once the line is another department's, so nothing to say. */
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-co' } });
    expect(screen.queryByRole('note')).toBeNull();
  });

  test('the form opens on today and every control wears the one field dress (格子整齐)', () => {
    draw();
    fireEvent.click(screen.getByText('New receipt'));
    const date = screen.getByLabelText('Receipt date') as HTMLInputElement;
    expect(date.value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    /* Payer, both account pickers, the description and the amount all carry
       the PV form's fieldInput class — no more bordered boxes beside bare
       selects (owner 2026-09-07: 有些有格子有些没有). */
    const dressed = [
      screen.getByLabelText(/Received from/),
      ...screen.getAllByRole('combobox'),
      screen.getByPlaceholderText('Description'),
      screen.getByLabelText('line 1 amount'),
    ];
    expect(dressed).toHaveLength(6); // the line's department is a select: a combobox too
    for (const el of dressed) expect(el.className, el.outerHTML.slice(0, 80)).toMatch(/fieldInput/);
    expect(date.closest('span')!.className).toMatch(/fieldInput/);
  });

  test('void confirms with the reversal sentence, then sends the id — offered on GENERAL rows only', async () => {
    voidAsync.mockClear(); confirmFn.mockClear();
    draw();
    expect(screen.getAllByLabelText(/^Void /)).toHaveLength(1); // only the GENERAL row
    fireEvent.click(screen.getByLabelText('Void HC-OR-2609-001'));
    await waitFor(() => expect(voidAsync).toHaveBeenCalledWith('g1'));
    expect(JSON.stringify(confirmFn.mock.calls[0]![0])).toMatch(/reversed/);
  });
});

describe('edit a posted receipt and re-post (owner 2026-09-07: 收钱的日期错了 → 做 b)', () => {
  test('the pencil sits on GENERAL POSTED rows only, seeds the form from the receipt, and Save & re-post PATCHes the whole receipt', async () => {
    updateAsync.mockClear();
    draw();
    expect(screen.getAllByLabelText(/^Edit /)).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Edit HC-OR-2609-001'));
    await waitFor(() => expect(screen.getByText('Edit HC-OR-2609-001 — saving re-posts it')).toBeTruthy());
    expect((screen.getByLabelText(/Received from/) as HTMLInputElement).value).toBe('ALLIANZ INSURANCE');
    const date = screen.getByLabelText('Receipt date') as HTMLInputElement;
    expect(date.value).toBe('03/09/2026');
    expect((screen.getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('888.00');
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: '28082026' } });
    fireEvent.blur(date);
    fireEvent.click(screen.getByText('Save & re-post'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalledWith({
      id: 'g1',
      payerName: 'ALLIANZ INSURANCE',
      receiptDate: '2026-08-28',
      bankAccountCode: '310-0010',
      lines: [{ description: '车险赔偿', creditAccountCode: '700-0000', amountSen: 88800, department: 'shared' }],
    }));
    /* The form closes and the next New starts clean. */
    await waitFor(() => expect(screen.queryByText(/saving re-posts it/)).toBeNull());
  });
});

describe('the official receipt of a general receipt (chew, 4 Dec 2026)', () => {
  test('only a posted general receipt offers the print; it hands over the payer, the account name and the lines', async () => {
    printFn.mockClear();
    fetchFn.mockReset();
    fetchFn.mockImplementation(async (path: string) => {
      if (path === '/accounting/units') return { units: [{ id: 'u1', building: 'SKYLINE EMBASSY', unitNumber: 'B-43A-08' }] };
      if (path === '/accounting/projects') return { projects: [{ id: 7, code: 'RN-2610-012', name: 'SO - SKYLINE RENO', funding: 'customer' }] };
      return { ...DETAIL_G1, lines: [{ ...DETAIL_G1.lines[0], unit_id: 'u1' }, { id: 'l2', line_no: 2, description: null, credit_account_code: '700-0000', amount_sen: 0, project_id: 7 }] };
    });
    draw();
    expect(screen.queryByLabelText('Print official receipt HC-ODR-2609-001')).toBeNull();
    expect(screen.queryByLabelText('Print official receipt HCDraftOR-2609-002')).toBeNull();
    fireEvent.click(screen.getByLabelText('Print official receipt HC-OR-2609-001'));
    await waitFor(() => expect(printFn).toHaveBeenCalledTimes(1));
    expect(fetchFn).toHaveBeenCalledWith('/receipts/g1');
    expect(printFn.mock.calls[0]).toEqual([{
      receipt_number: 'HC-OR-2609-001', receipt_date: '2026-09-03', payer_name: 'ALLIANZ INSURANCE', status: 'POSTED',
      money_account: 'MAYBANK',
      /* A line's unit; another line with no unit names its project (without "SO - "). */
      unit: 'SKYLINE EMBASSY B-43A-08, SKYLINE RENO',
      lines: [{ description: '车险赔偿', amount_sen: 88800 }, { description: 'Other Income', amount_sen: 0 }],
      total_sen: 88800,
    }, { action: 'print' }]);
  });

  test('Unit: each line once; nothing when no line names a unit or project', async () => {
    const { receiptUnitOf } = await import('./Receipts');
    const units = [{ id: 'u1', building: 'SKYLINE EMBASSY', unitNumber: 'B-43A-08' }];
    expect(receiptUnitOf([{ unit_id: 'u1' }, { unit_id: 'u1' }], units, [])).toBe('SKYLINE EMBASSY B-43A-08');
    expect(receiptUnitOf([{ unit_id: null, project_id: null }], units, [])).toBeNull();
  });
});
