/* The two-document split (owner 2026-08-30, AutoCount in hand: 正常 auto count
   是可以选payment voucher / AP Payment). What is pinned:
     • ?type=ap — supplier required, NO hand-written lines, tick a PI to pay it
       in full, and the save composes ONE GL line debiting the AP control;
     • plain /new — expense lines, no supplier, no PI section;
     • Paid From offers ONLY money accounts, pre-filled from BANK_DEFAULT.
   The server-side halves (money-account refusal, the roles window) are
   backend/src/scm/routes/accountRoles.test.ts. */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';

const mutateAsync = vi.fn(async (_body: Record<string, unknown>) => ({ id: 'pv-1', pvNumber: 'PV-2609-001' }));

const extractAsync = vi.fn(async () => ({ bills: [] }));
const uploadPvAsync = vi.fn(async (_v: { pvId: string; file: { name: string } }) => ({ ok: true, file: { id: 'f1' } }));
/* Set by the copy-as-new test; undefined everywhere else (no ?copyFrom → the
   detail hook is disabled and the page never sees it). */
let copySourceDetail: { paymentVoucher: Record<string, unknown>; lines: Array<Record<string, unknown>>; allocations: unknown[] } | undefined;
/* What other unposted vouchers already applied (docs/bugs/0653) — empty
   everywhere but the reservations test, which sets and restores it. */
let reservations: { byPi: Record<string, number>; byApInvoice: Record<string, number>; holders: Record<string, string[]> } = { byPi: {}, byApInvoice: {}, holders: {} };
/* The document a Customer Refund names (§14) — set by the refund test. */
let refundSource: Record<string, unknown> | undefined;
/* Conts (finance phase 1.5): the project field reads its own queries; this page's tests are about the voucher. */
vi.mock('../../conts/ProjectLimitField', () => ({
  ProjectLimitField: ({ onChange }: { onChange: (id: number | null) => void }) => <button type="button" onClick={() => onChange(7)}>pick project 7</button>,
}));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => vi.fn(async () => true) }));
/* The pickers' field is a combobox input, like the real one (it comes before the account on a line). */
/* The sub-departments a line names (SOP 1.1; chew 4 Nov 2026). */
vi.mock('../../conts/subDepartmentQueries', () => ({
  useSubDepartments: () => ({ data: { subDepartments: [
    { id: 's-gen', department: 'rental', name: 'Rental (general)', fixedKey: 'rental_general', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-cln', department: 'rental', name: 'Cleaning', fixedKey: null, staffDepartmentId: null, active: true, sort: 30 },
    { id: 's-dc', department: 'supply', name: 'Renovation (Dream Crafter)', fixedKey: 'dreamcrafter', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-tc', department: 'supply', name: 'In-house Reno (The Conts)', fixedKey: 'theconts', staffDepartmentId: null, active: true, sort: 20 },
    { id: 's-co', department: 'shared', name: 'Company', fixedKey: 'company', staffDepartmentId: null, active: true, sort: 10 },
  ] } }),
}));
vi.mock('../../conts/Pickers', () => ({
  UnitPicker: ({ value, onChange, ariaLabel }: { value: string | null; onChange: (v: string | null) => void; ariaLabel: string }) => <input role="combobox" aria-label={ariaLabel} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />,
  ProjectPicker: ({ value, onChange, ariaLabel }: { value: number | null; onChange: (v: number | null) => void; ariaLabel: string }) => <input role="combobox" aria-label={ariaLabel} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} />,
}));
/* The projects a line can name: 7 a customer's, 8 the company's own, made for a unit to rent out. */
vi.mock('../../conts/projectLimitQueries', () => ({
  useProjectOptions: () => ({ data: { projects: [
    { id: 7, code: 'RN-7', name: 'ASTER HILL A-08-11', funding: 'customer', internal_department: null },
    { id: 8, code: 'RN-8', name: 'OWN UNIT B-2-3', funding: 'internal', internal_department: 'rental' },
  ] } }),
  /* The unit list, with the contracts a line's note goes by (UnitMoneyNote.tsx): u-managed is one we only manage. */
  useUnitOptions: () => ({ data: { units: [{ id: 'u-managed', building: 'MAPLE', unitNumber: 'Z-12-03', contracts: [{ kind: 'managed', startsOn: '2026-01-01', endsOn: null, current: true }] }] } }),
}));
vi.mock('../../vendor/scm/lib/payment-voucher-queries', () => ({
  useCreatePaymentVoucher: () => ({ mutateAsync, isPending: false }),
  usePvReservations: () => ({ data: reservations, isLoading: false }),
  NO_RESERVATIONS: { byPi: {}, byApInvoice: {}, holders: {} },
  usePaymentVoucherDetail: (id: string | null) => ({ data: id ? copySourceDetail : undefined, isLoading: false }),
  useRefundSource: (_type: string, docNo: string) => ({ data: docNo && refundSource ? { source: refundSource } : undefined, isLoading: false, isError: false, error: null }),
  useExtractBills: () => ({ mutateAsync: extractAsync, isPending: false }),
  useUploadPvFile: () => ({ mutateAsync: uploadPvAsync, isPending: false }),
  fileToBase64: async (f: File) => `b64:${f.name}`,
  useSupplierAdvances: () => ({ data: { advances: [
    { id: 1, supplier_id: 'sup-1', pv_id: 'pv-old', pv_number: 'PV-2608-777', amount_sen: 80000, applied_sen: 30000, remaining_sen: 50000, created_at: '2026-08-20' },
  ], totalRemainingSen: 50000 }, isLoading: false }),
}));
vi.mock('../../lib/idempotency', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/idempotency')>()), useIdempotencyKey: () => 'idem-1' }));
/* The AP invoices (non-stock bills) the picker lists BESIDE the PIs. */
vi.mock('../../vendor/scm/lib/ap-invoice-queries', () => ({
  useApInvoices: () => ({ data: { rows: [
    { kind: 'API', id: 'api-1', invoiceNumber: '2990-API-2609-001', supplierId: 'sup-1', supplierCode: 'S001', supplierName: 'Foshan Chairs', supplierInvoiceRef: 'RENT-9', invoiceDate: '2026-09-03', dueDate: null, currency: 'MYR', totalSen: 42000, paidSen: 0, outstandingSen: 42000, status: 'POSTED' },
    /* What owners are owed for a month: paid on the Unit report, so not offered here. */
    { kind: 'API', id: 'api-own', invoiceNumber: '2990-API-2609-009', supplierId: 'sup-own', supplierCode: 'S009', supplierName: 'Owner Shares', supplierInvoiceRef: 'PS SEP26', invoiceDate: '2026-09-30', dueDate: null, currency: 'MYR', totalSen: 90000, paidSen: 0, outstandingSen: 90000, status: 'POSTED', ownerMonth: '2026-09' },
    { kind: 'API', id: 'api-a', invoiceNumber: '2990-API-2612-001', supplierId: 'sup-split', supplierCode: 'S009', supplierName: 'Owner Shares', supplierInvoiceRef: 'PS SEP26', invoiceDate: '2026-09-30', dueDate: null, currency: 'MYR', totalSen: 50000, paidSen: 0, outstandingSen: 50000, status: 'POSTED' },
    { kind: 'API', id: 'api-b', invoiceNumber: '2990-API-2612-002', supplierId: 'sup-split', supplierCode: 'S009', supplierName: 'Owner Shares', supplierInvoiceRef: 'PS SEP26', invoiceDate: '2026-09-30', dueDate: null, currency: 'MYR', totalSen: 47000, paidSen: 0, outstandingSen: 47000, status: 'POSTED' },
  ] }, isLoading: false }),
}));
/* The company's pay-from bank (BANK_PAY_DEFAULT); unset = the receive bank. */
let payFromRole: string | null = null;
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  /* The real pure helpers stay (postableAccounts — docs/bugs/0693); only the hooks are stubbed. */
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  isControlSpecial: (s: string | null | undefined) => s === 'SDC' || s === 'SCC' || s === 'SBS',
  useAccounts: () => ({ data: { accounts: [
    { account_code: '310-0010', account_name: 'Bank — Maybank', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '310-0020', account_name: 'Bank — Hong Leong', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '320-1000', account_name: 'Cash in hand', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '900-A002', account_name: 'Advertisement', account_type: 'EXPENSE', is_active: true, acc_money: false },
    { account_code: '400-0000', account_name: 'Account Payable', account_type: 'LIABILITY', is_active: true, acc_money: false },
    { account_code: '405-0000', account_name: 'Other Creditos', account_type: 'LIABILITY', is_active: true, acc_money: false },
    { account_code: '405-0004', account_name: 'Rent collected for owners', account_type: 'LIABILITY', is_active: true, acc_money: false },
    { account_code: '550-0060', account_name: 'Long term income', account_type: 'INCOME', is_active: true, acc_money: false },
  ] }, isLoading: false }),
  useAccountRoles: () => ({ data: { roles: { BANK_DEFAULT: '310-0010', ...(payFromRole ? { BANK_PAY_DEFAULT: payFromRole } : {}), AP: '400-0000', AP_OTHER: '405-0000', AR: '300-0000' }, overridden: {} }, isLoading: false }),
  useSaveBankDefault: () => ({ mutate: vi.fn(), isPending: false }),
}));
const { PI_ROWS } = vi.hoisted(() => ({ PI_ROWS: () => ({ data: { purchaseInvoices: [
    { id: 'pi-1', invoice_number: '2990-PI-2609-001', supplier_invoice_ref: 'INV-77', supplier_id: 'sup-1', status: 'POSTED', total_sen: 255000, paid_sen: 0, invoice_date: '2026-09-01' },
    { id: 'pi-2', invoice_number: '2990-PI-2609-002', supplier_invoice_ref: null, supplier_id: 'sup-1', status: 'POSTED', total_sen: 100000, paid_sen: 40000, invoice_date: '2026-08-15' },
    { id: 'pi-9', invoice_number: '2990-PI-2608-018', supplier_invoice_ref: null, supplier_id: 'sup-405', status: 'POSTED', total_sen: 1644000, paid_sen: 0, invoice_date: '2026-08-20' },
  ] }, isLoading: false }) }));
vi.mock('../../vendor/scm/lib/purchase-invoice-queries', () => ({
  usePurchaseInvoices: PI_ROWS,
  useSupplierPayablePis: PI_ROWS,
}));
vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  useSuppliers: () => ({ data: [
    { id: 'sup-1', code: 'S001', name: 'Foshan Chairs', currency: 'MYR' },
    { id: 'sup-405', code: '405-Z002', name: 'Zhejiang Ju Miao', currency: 'MYR' },
    /* No invoice anywhere — the prepay-only case. */
    { id: 'sup-2', code: 'S002', name: 'Empty Hands Sdn Bhd', currency: 'MYR' },
    { id: 'sup-own', code: 'S009', name: 'Owner Shares', currency: 'MYR' },
  ], isLoading: false }),
  useSupplierDetail: () => ({ data: { supplier: { id: 'sup-1', currency: 'MYR' } } }),
}));
vi.mock('../../vendor/scm/lib/currencies-queries', async (importOriginal) => ({
  ...(await importOriginal() as object),
  useActiveCurrencies: () => ({ data: [] }),
  rateFor: () => 1,
}));

import { PaymentVoucherNew } from './PaymentVoucherNew';
import { stashPvFiles, takePvFiles } from '../../vendor/scm/lib/pv-file-handoff';
import { todayMyt } from '../../vendor/scm/lib/dates';

const draw = (url: string) => render(
  <MemoryRouter initialEntries={[url]}><PaymentVoucherNew /></MemoryRouter>,
);

describe('the AP Payment (?type=ap)', () => {
  test('supplier required, no hand-written lines, tick pays in full, and the save debits AP', async () => {
    draw('/scm/payment-vouchers/new?type=ap');
    expect(screen.getByText('New AP payment')).toBeTruthy();
    /* No expense-lines card — the GL line is composed, not typed. */
    expect(screen.queryByText('Lines')).toBeNull();

    /* The supplier picker is a type-to-search combobox now — open and pick. */
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));
    /* The list shows each invoice's DATE, oldest first — the order you settle
       a supplier in (owner: 我也要看invoice 的日期). */
    const numbers = screen.getAllByText(/2990-PI-26/).map((el) => el.textContent);
    expect(numbers).toEqual(['2990-PI-2609-002', '2990-PI-2609-001']);
    expect(screen.getByText('15/08/2026')).toBeTruthy();

    /* Tick the first invoice — the amount becomes its full outstanding, and
       the footer spells out the entry it will book. */
    fireEvent.click(screen.getByLabelText('Pay 2990-PI-2609-001 in full'));
    expect(screen.getByText(/Applying RM 2,550\.00/)).toBeTruthy();
    expect(screen.getByText(/Books: Dr 400-0000 Account Payable RM 2,550\.00/)).toBeTruthy();

    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.purpose).toBe('SUPPLIER_PAYMENT');
    expect(payload.supplierId).toBe('sup-1');
    expect(payload.lines).toEqual([
      expect.objectContaining({ debitAccountCode: '400-0000', amountSen: 255000 }),
    ]);
    expect(payload.allocations).toEqual([{ piId: 'pi-1', amountSen: 255000 }]);
  });

  test('a 405-x supplier debits AP_OTHER — the split follows the code, not the screen', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('405-Z002 · Zhejiang Ju Miao'));
    fireEvent.click(screen.getByLabelText('Pay 2990-PI-2608-018 in full'));
    const books = String(screen.getByText(/Books:/).textContent);
    expect(books).toContain('Dr 405-0000');
    expect(books).toContain('16,440.00');
    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.supplierId).toBe('sup-405');
    expect(payload.lines).toEqual([
      expect.objectContaining({ debitAccountCode: '405-0000', amountSen: 1644000 }),
    ]);
  });

  test('unticking takes the invoice back out — nothing applied, save refused with a sentence', () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));
    const tick = screen.getByLabelText('Pay 2990-PI-2609-002 in full');
    fireEvent.click(tick);
    /* Partial outstanding: 1,000.00 − 400.00 already paid = 600.00 */
    expect(screen.getByText(/Applying RM 600\.00/)).toBeTruthy();
    fireEvent.click(tick);
    expect(screen.getByText(/Applying RM 0\.00/)).toBeTruthy();
    /* Nothing applied -> the save is not even offered. */
    expect((screen.getByText('Create AP Payment').closest('button') as HTMLButtonElement).disabled).toBe(true);
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe('an AP invoice beside the purchase invoices (owner 2026-09-06)', () => {
  test('the supplier\'s open AP invoice lists with an AP tag, ticks like a PI, and the payload names apInvoiceId', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));
    expect(screen.getByText('2990-API-2609-001')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Pay 2990-API-2609-001 in full'));
    expect(screen.getByText(/Applying RM 420\.00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.allocations).toEqual([{ apInvoiceId: 'api-1', amountSen: 42000 }]);
    expect(payload.lines).toEqual([expect.objectContaining({ debitAccountCode: '400-0000', amountSen: 42000 })]);
  });
});

/* chew, 23 Dec 2026: owners are paid by ticking units on the Unit report, which makes the voucher itself. */
describe('what owners are owed for a month', () => {
  test('is named and not offered, also when the address asks for it', () => {
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-own&pi=api-own');
    expect(screen.getByText('2990-API-2609-009 owes owners, unit by unit: tick the units on the Unit report and press Paid there.')).toBeTruthy();
    expect(screen.queryByLabelText('Pay 2990-API-2609-009 in full')).toBeNull();
    expect(screen.getByText(/Applying RM 0\.00/)).toBeTruthy();
  });
});

/* docs/bugs/0889 — a purchase invoice's Record payment opens this page with
   ?supplier= and ?pi=, because the voucher is the only way a supplier is paid. */
describe('opened from a purchase invoice', () => {
  test('arrives with the supplier chosen and that invoice ticked in full, and saves it', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-1&pi=pi-1');
    expect((screen.getByLabelText('Pay 2990-PI-2609-001 in full') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Pay 2990-PI-2609-002 in full') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/Applying RM 2,550\.00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.supplierId).toBe('sup-1');
    expect(payload.allocations).toEqual([{ piId: 'pi-1', amountSen: 255000 }]);
  });

  /* Finance, 24 Dec 2026: Make voucher on a request booked as two AP invoices pays both on one voucher. */
  test('two AP invoices of a split request are both ticked in full', () => {
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-split&pi=api-a,api-b&amount=100');
    expect(screen.getByText(/Applying RM 970\.00/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Pay 2990-API-2612-002 in full'));
    expect(screen.getByText(/Applying RM 500\.00/)).toBeTruthy();
  });

  test('an operator who unticks it is not overruled', () => {
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-1&pi=pi-1');
    const tick = screen.getByLabelText('Pay 2990-PI-2609-001 in full') as HTMLInputElement;
    fireEvent.click(tick);
    expect(tick.checked).toBe(false);
    expect(screen.getByText(/Applying RM 0\.00/)).toBeTruthy();
  });

  test('an invoice the supplier\'s list does not carry is not ticked', () => {
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-1&pi=pi-9');
    expect(screen.getByText(/Applying RM 0\.00/)).toBeTruthy();
  });

  /* Make voucher on a balance request (finance, 10 Dec 2026): its bill ticked for the request's amount, not the bill's. */
  test('an AP invoice from a payment request is ticked for ?amount=, at most what it owes', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-1&pi=api-1&amount=15000');
    expect(screen.getByText(/Applying RM 150\.00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync.mock.calls[0]![0].allocations).toEqual([{ apInvoiceId: 'api-1', amountSen: 15000 }]);
  });

  test('an amount over what the bill owes stops at what it owes', () => {
    draw('/scm/payment-vouchers/new?type=ap&supplier=sup-1&pi=api-1&amount=99999');
    expect(screen.getByText(/Applying RM 420\.00/)).toBeTruthy();
  });

  test('a plain Payment Voucher ignores both', () => {
    draw('/scm/payment-vouchers/new?supplier=sup-1&pi=pi-1');
    expect(screen.getByText('New payment voucher')).toBeTruthy();
    expect(screen.queryByLabelText('Pay 2990-PI-2609-001 in full')).toBeNull();
  });
});

describe('paying ahead (预付) on the AP Payment', () => {
  test('a prepay figure joins the total, the payload, and the Books line; the old advance is pointed at', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));

    /* The banner names the supplier's UNSPENT advance and its holding voucher. */
    expect(screen.getByText(/already holds RM 500\.00 of unspent advance/)).toBeTruthy();
    expect(screen.getByText('PV-2608-777')).toBeTruthy();

    /* Tick one invoice + type a prepay — the composed AP line carries BOTH. */
    fireEvent.click(screen.getByLabelText('Pay 2990-PI-2609-002 in full'));
    const prepay = screen.getByLabelText('Prepay amount') as HTMLInputElement;
    fireEvent.focus(prepay);
    fireEvent.change(prepay, { target: { value: '1000.00' } });
    fireEvent.blur(prepay);
    expect(screen.getByText(/incl\. prepay RM 1,000\.00/)).toBeTruthy();

    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.lines).toEqual([
      expect.objectContaining({ debitAccountCode: '400-0000', amountSen: 60000 + 100000 }),
    ]);
    expect(payload.allocations).toEqual([{ piId: 'pi-2', amountSen: 60000 }]);
  });

  test('a supplier with NO outstanding invoice still gets the prepay box — the advance is the whole voucher (owner 2026-09-06)', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S002 · Empty Hands Sdn Bhd'));
    /* The empty-list sentence no longer swallows the box. */
    expect(screen.getByText(/no outstanding invoices — a prepay below/)).toBeTruthy();
    const prepay = screen.getByLabelText('Prepay amount') as HTMLInputElement;
    fireEvent.focus(prepay);
    fireEvent.change(prepay, { target: { value: '500.00' } });
    fireEvent.blur(prepay);
    const save = screen.getByText('Create AP Payment').closest('button') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload.lines).toEqual([expect.objectContaining({ debitAccountCode: '400-0000', amountSen: 50000 })]);
    /* Nothing to knock off — the payload carries no allocation at all. */
    expect(payload.allocations ?? []).toEqual([]);
  });
});

describe('copy as new (?copyFrom=…)', () => {
  test('content rides over — payee, Paid From, lines — while date stays today and nothing is applied', async () => {
    copySourceDetail = {
      paymentVoucher: {
        id: 'pv-9', pv_number: 'PV-2608-009', payee_name: 'TNB', voucher_date: '2026-08-01',
        credit_account_code: '320-1000', notes: 'august bill', currency: 'MYR', exchange_rate: 1, purpose: 'OTHER',
      },
      lines: [
        { description: 'Electricity Aug', debit_account_code: '900-A002', amount_sen: 45000 },
        { description: 'Deposit topup', debit_account_code: '900-A002', amount_sen: 5000 },
      ],
      allocations: [],
    };
    try {
      draw('/scm/payment-vouchers/new?copyFrom=pv-9');
      await waitFor(() => expect(screen.getByDisplayValue('TNB')).toBeTruthy());
      expect(screen.getByText(/Copied from PV-2608-009/)).toBeTruthy();
      expect(screen.getByDisplayValue('Electricity Aug')).toBeTruthy();
      expect(screen.getByDisplayValue('Deposit topup')).toBeTruthy();
      /* Identity is NOT copied: the source's August date never appears. */
      expect(screen.queryByDisplayValue('2026-08-01')).toBeNull();
    } finally {
      copySourceDetail = undefined;
    }
  });
});

describe('the plain Payment Voucher (/new)', () => {
  test('expense lines only — no supplier, no PI section, and Paid From offers only money', () => {
    draw('/scm/payment-vouchers/new');
    expect(screen.getByText('New payment voucher')).toBeTruthy();
    expect(screen.getByText('Lines')).toBeTruthy();
    expect(screen.queryByLabelText(/Supplier/)).toBeNull();
    expect(screen.queryByText('Bills to pay')).toBeNull();

    /* The Paid From combobox: pre-filled with the default bank's label, and
       its open list offers money accounts only — expense and AP are gone. */
    const paidFrom = screen.getByLabelText(/Paid from/) as HTMLInputElement;
    expect(paidFrom.value).toBe('310-0010 · Bank — Maybank');
    fireEvent.focus(paidFrom);
    expect(screen.getByText('320-1000 · Cash in hand')).toBeTruthy();
    expect(screen.queryByText(/900-A002/)).toBeNull();
    expect(screen.queryByText(/400-0000/)).toBeNull();
  });

  /* Houzs 5596706af: receive in one bank, pay from another (BANK_PAY_DEFAULT). */
  test('Paid From pre-fills the paying bank when the company has one, not the receiving bank', () => {
    payFromRole = '310-0020';
    try {
      draw('/scm/payment-vouchers/new');
      expect((screen.getByLabelText(/Paid from/) as HTMLInputElement).value).toBe('310-0020 · Bank — Hong Leong');
    } finally {
      payFromRole = null;
    }
  });

  /* chew 3 Nov 2026: "开pv 的时候就是直接在key payee 那边" — a new voucher opens with the cursor in Payee. */
  test('a new voucher opens ready to type the payee', () => {
    render(<MemoryRouter initialEntries={['/scm/payment-vouchers/new']}><PaymentVoucherNew /></MemoryRouter>);
    expect(document.activeElement).toBe(screen.getByLabelText(/Payee/));
  });

  /* chew 3 Nov 2026: "如果是ap payment 就是直接在找supplier 那边" — on opening, and on switching to an AP Payment. */
  test('an AP Payment opens ready to type the supplier, also when switched to from a plain voucher', () => {
    const view = render(<MemoryRouter initialEntries={['/scm/payment-vouchers/new?type=ap']}><PaymentVoucherNew /></MemoryRouter>);
    expect(document.activeElement).toBe(screen.getByLabelText(/Supplier */));
    view.unmount();
    let go: (to: string) => void = () => undefined;
    const Nav = () => { const n = useNavigate(); go = n; return null; };
    render(<MemoryRouter initialEntries={['/scm/payment-vouchers/new']}><Nav /><Routes><Route path="/scm/payment-vouchers/new" element={<PaymentVoucherNew />} /></Routes></MemoryRouter>);
    expect(document.activeElement).toBe(screen.getByLabelText(/Payee/));
    act(() => go('/scm/payment-vouchers/new?type=ap'));
    expect(document.activeElement).toBe(screen.getByLabelText(/Supplier */));
  });

  test('a scanned bill with vendor memory pre-fills payee AND account — 记忆自动帮我填', () => {
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/scm/payment-vouchers/new',
        state: { billPrefill: {
          extraction: {
            vendorName: 'TENAGA NASIONAL BERHAD', vendorRegNo: null, documentKind: 'bill' as const,
            invoiceNumber: 'INV-77', invoiceDate: '2026-09-01', dueDate: null,
            currency: 'MYR', totalSen: 15000, sstSen: null, lines: [],
          },
          memory: { payeeName: 'TNB', debitAccountCode: '900-A002', purpose: 'OTHER', timesSeen: 3 },
        } },
      }]}><PaymentVoucherNew /></MemoryRouter>,
    );
    /* The operator's own casing beats the print, and the account is what THEY
       saved last time — shown resolved, still editable. */
    expect((screen.getByLabelText(/Payee/) as HTMLInputElement).value).toBe('TNB');
    expect((screen.getByLabelText('Account *') as HTMLInputElement).value).toBe('900-A002 · Advertisement');
  });

  /* 普通 payment scan bill 可以 default 放今天吗 → 做 (owner 2026-09-08): the
     bill's date no longer overwrites the voucher's — that stays today, the
     day he records the payment — and rides in the notes instead. */
  test('a scanned bill leaves the voucher dated TODAY; the bill\'s own date goes to the notes', () => {
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/scm/payment-vouchers/new',
        state: { billPrefill: {
          extraction: {
            vendorName: '99 SPEEDMART S/B', vendorRegNo: null, documentKind: 'receipt' as const,
            invoiceNumber: 'T0012', invoiceDate: '2026-08-25', dueDate: '2026-09-15',
            currency: 'MYR', totalSen: 1910, sstSen: null, lines: [],
          },
          memory: null,
        } },
      }]}><PaymentVoucherNew /></MemoryRouter>,
    );
    const [y, m, d] = todayMyt().split('-');
    const date = screen.getByLabelText(/Voucher Date/) as HTMLInputElement;
    expect(date.value).toBe(`${d}/${m}/${y}`);
    expect(date.value).not.toBe('25/08/2026');
    expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('BILL T0012 · DATED 25/08/2026 · DUE 15/09/2026');
  });

  test('a scanned bill\'s FILES ride the stash and attach right after the save (print pv include ocr 的文件一起)', async () => {
    mutateAsync.mockClear();
    uploadPvAsync.mockClear();
    stashPvFiles([
      { name: 'tnb-page-1.pdf', mime: 'application/pdf', dataBase64: 'b64:tnb-page-1.pdf' },
      { name: 'tnb-page-2.jpg', mime: 'image/jpeg', dataBase64: 'b64:tnb-page-2.jpg' },
    ]);
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/scm/payment-vouchers/new',
        state: { billPrefill: {
          extraction: {
            vendorName: 'TENAGA NASIONAL BERHAD', vendorRegNo: null, documentKind: 'bill' as const,
            invoiceNumber: 'INV-77', invoiceDate: '2026-09-01', dueDate: null,
            currency: 'MYR', totalSen: 15000, sstSen: null, lines: [],
          },
          memory: { payeeName: 'TNB', debitAccountCode: '900-A002', purpose: 'OTHER', timesSeen: 3 },
        } },
      }]}><PaymentVoucherNew /></MemoryRouter>,
    );
    /* The page took the stash (cleared for the next voucher) and says so. */
    expect(takePvFiles()).toEqual([]);
    expect(screen.getByText(/2 scanned file\(s\) will be attached/)).toBeTruthy();
    expect(screen.getByText(/tnb-page-1\.pdf, tnb-page-2\.jpg/)).toBeTruthy();

    /* The line names its department, then it saves. */
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-co' } });
    fireEvent.click(screen.getByText('Create Voucher'));
    await waitFor(() => expect(uploadPvAsync).toHaveBeenCalledTimes(2));
    /* AFTER the create, onto ITS id, in scan order — sort_no is print order. */
    expect(uploadPvAsync.mock.calls.map((c) => [c[0].pvId, c[0].file.name])).toEqual([
      ['pv-1', 'tnb-page-1.pdf'],
      ['pv-1', 'tnb-page-2.jpg'],
    ]);
    await waitFor(() => expect(screen.getByText(/2 scanned file\(s\) attached/)).toBeTruthy());
  });

  test('Insert adds a line and lands on its account; Enter on an amount moves down, adding a line at the end (owner 2026-09-06)', () => {
    draw('/scm/payment-vouchers/new');
    expect(screen.queryByLabelText('line 2 amount')).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('line 1 amount'), { key: 'Insert' });
    const second = screen.getByLabelText('line 2 amount');
    const landed = document.activeElement as HTMLElement | null;
    expect(landed?.getAttribute('role')).toBe('combobox');
    expect(landed?.closest('[data-line]')?.contains(second)).toBe(true);

    fireEvent.keyDown(second, { key: 'Enter' });
    const third = screen.getByLabelText('line 3 amount');
    expect((document.activeElement as HTMLElement | null)?.closest('[data-line]')?.contains(third)).toBe(true);
  });

  /* The owner's typing order (2026-09-08: 可以先 account, 再到 description, 再到
     amount 吗) — Tab follows the DOM, so the DOM says account, description,
     amount, as the AP invoice and the Other Debtor bill already do. */
  test('a line reads account, then description, then amount — in that Tab order', () => {
    draw('/scm/payment-vouchers/new');
    const line = screen.getByLabelText('line 1 amount').closest('[data-line]')!;
    const account = line.querySelector('[role="combobox"]')!;
    const description = line.querySelector('input[placeholder^="e.g. Sea freight"]')!;
    const amount = screen.getByLabelText('line 1 amount');
    const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(before(account, description)).toBe(true);
    expect(before(description, amount)).toBe(true);
  });

  /* 像 autocount 按 f3 (owner 2026-09-08): F3 anywhere on the form is the
     Create button; Ctrl+S too. An unfinished voucher gets the button's own
     sentence, not a half save. */
  test('F3 creates the voucher once it is complete; on an unfinished one it only explains', async () => {
    mutateAsync.mockClear();
    const filled = render(
      <MemoryRouter initialEntries={[{
        pathname: '/scm/payment-vouchers/new',
        state: { billPrefill: {
          extraction: {
            vendorName: 'TENAGA NASIONAL BERHAD', vendorRegNo: null, documentKind: 'bill' as const,
            invoiceNumber: 'INV-77', invoiceDate: '2026-09-01', dueDate: null,
            currency: 'MYR', totalSen: 15000, sstSen: null, lines: [],
          },
          memory: { payeeName: 'TNB', debitAccountCode: '900-A002', purpose: 'OTHER', timesSeen: 3 },
        } },
      }]}><PaymentVoucherNew /></MemoryRouter>,
    );
    expect(screen.getByText('F3 saves')).toBeTruthy();
    /* The line names its department, then F3 saves. */
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-co' } });
    const f3 = new KeyboardEvent('keydown', { key: 'F3', cancelable: true, bubbles: true });
    window.dispatchEvent(f3);
    expect(f3.defaultPrevented).toBe(true);
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    /* Off the window before the next page listens, or two forms hear one key. */
    filled.unmount();

    /* A fresh, empty voucher: F3 says what is missing and saves nothing. */
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true, bubbles: true }));
    expect(await screen.findByText('Enter a payee')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  test('the account search actually narrows — 打关键字眼 finds the account', () => {
    draw('/scm/payment-vouchers/new');
    const paidFrom = screen.getByLabelText(/Paid from/) as HTMLInputElement;
    fireEvent.focus(paidFrom);
    fireEvent.change(paidFrom, { target: { value: 'cash' } });
    expect(screen.getByText('320-1000 · Cash in hand')).toBeTruthy();
    expect(screen.queryByText(/Bank — Maybank/)).toBeNull();
    /* Picking writes the VALUE and restores the full label. */
    fireEvent.mouseDown(screen.getByText('320-1000 · Cash in hand'));
    expect(paidFrom.value).toBe('320-1000 · Cash in hand');
  });
});

describe('invoices another unapproved voucher already applies stay off the picker (owner 2026-09-07: payment 已经分配了就不要显示)', () => {
  test('a fully reserved invoice is not offered; a partly reserved one offers only what is left', () => {
    reservations = {
      byPi: { 'pi-2': 60000, 'pi-1': 55000 },
      byApInvoice: { 'api-1': 42000 },
      holders: { 'pi-2': ['2990-HPV-2609-003'], 'pi-1': ['2990-HPV-2609-004'], 'api-1': ['2990-HPV-2604-006'] },
    };
    try {
      draw('/scm/payment-vouchers/new?type=ap');
      fireEvent.focus(screen.getByLabelText(/Supplier \*/));
      fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));
      /* pi-2: 600.00 outstanding, 600.00 reserved → gone. api-1: 420.00 reserved in full → gone. */
      expect(screen.queryByText('2990-PI-2609-002')).toBeNull();
      expect(screen.queryByText('2990-API-2609-001')).toBeNull();
      /* pi-1: 2,550.00 − 550.00 reserved → 2,000.00 is all that can be applied. */
      expect(screen.getByText('2990-PI-2609-001')).toBeTruthy();
      fireEvent.click(screen.getByLabelText('Pay 2990-PI-2609-001 in full'));
      expect(screen.getByText(/Applying RM 2,000\.00/)).toBeTruthy();
    } finally {
      reservations = { byPi: {}, byApInvoice: {}, holders: {} };
    }
  });
});

describe('the Customer Refund (?type=refund, §14)', () => {
  test('names the document, reads its customer and payments, and the save carries the source and the amount — no lines, no payee typed', async () => {
    mutateAsync.mockClear();
    refundSource = {
      type: 'SO', docNo: '2990-SO-2607-001', status: 'CANCELLED',
      customer: { name: 'Ah Meng', phone: '0123', customerId: 'cust-1', debtorCode: null },
      payments: [
        { id: 'p1', paidOn: '2026-07-01', method: 'transfer', provider: null, amountSen: 50000, booked: true },
        { id: 'p2', paidOn: '2026-07-02', method: 'imported', provider: null, amountSen: 30000, booked: false },
      ],
      bookedSen: 50000, refunds: [{ id: 'pv-old', pvNumber: '2990-MRF-2607-001', status: 'POSTED', voucherDate: '2026-07-20', totalSen: 20000 }],
      refundedSen: 20000, refundableSen: 30000, eligible: true, reason: null,
      /* Two deposit invoices still stand on the order (docs/bugs/0860). */
      deposits: { count: 2, standingSen: 150000 },
    };
    draw('/scm/payment-vouchers/new?type=refund');
    expect(screen.getByText('New customer refund')).toBeTruthy();
    /* No lines card, no payee box, no transfer toggle — the body is the document. */
    expect(screen.queryByText('Lines')).toBeNull();
    expect(screen.queryByText('内部转账 Transfer')).toBeNull();
    const doc = screen.getByLabelText('Refunded document') as HTMLInputElement;
    fireEvent.change(doc, { target: { value: ' 2990-SO-2607-001 ' } });
    fireEvent.keyDown(doc, { key: 'Enter' });
    await waitFor(() => expect((screen.getByLabelText('Customer') as HTMLInputElement).value).toBe('Ah Meng · 0123'));
    /* The deposit-invoice half is said before the voucher is raised (docs/bugs/0860). */
    expect(screen.getByText(/2 deposit invoices standing for/)).toBeTruthy();
    /* Payments with their ledger flag; the AutoCount-era row says so. */
    expect(screen.getByText('✓ booked')).toBeTruthy();
    expect(screen.getByText('AutoCount era')).toBeTruthy();
    expect(screen.getByText('RM 300.00 refundable')).toBeTruthy();
    expect(screen.getByText('2990-MRF-2607-001').closest('a')!.getAttribute('href')).toBe('/scm/payment-vouchers/pv-old');
    /* The amount opened at the headroom; type a partial. */
    const amount = screen.getByLabelText('Refund amount') as HTMLInputElement;
    expect(amount.value).toBe('300.00');
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '120' } });
    fireEvent.blur(amount);
    expect(screen.getByText(/Books: Dr 300-0000 Trade Debtors \(Ah Meng\) RM 120\.00 · Cr 310-0010 RM 120\.00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Create Refund'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const payload = mutateAsync.mock.calls[0]![0];
    expect(payload).toMatchObject({
      purpose: 'CUSTOMER_REFUND', payeeName: 'Ah Meng', supplierId: null, creditAccountCode: '310-0010',
      refundSourceType: 'SO', refundSourceDocNo: '2990-SO-2607-001', refundAmountSen: 12000, lines: [],
    });
    refundSource = undefined;
  });

  test('an ineligible document says why and the amount stays shut', async () => {
    mutateAsync.mockClear();
    refundSource = {
      type: 'SI', docNo: 'HC-SI-2607-001', status: 'SENT',
      customer: { name: 'Ali', phone: null, customerId: null, debtorCode: 'D001' },
      payments: [{ id: 'sp1', paidOn: '2026-07-01', method: 'transfer', provider: null, amountSen: 80000, booked: true }],
      bookedSen: 80000, refunds: [], refundedSen: 0, refundableSen: 80000, eligible: false,
      reason: 'HC-SI-2607-001 still stands (SENT) — a refund would leave the customer owing it again.',
    };
    draw('/scm/payment-vouchers/new?type=refund');
    fireEvent.click(screen.getByText('Sales Invoice'));
    const doc = screen.getByLabelText('Refunded document') as HTMLInputElement;
    fireEvent.change(doc, { target: { value: 'HC-SI-2607-001' } });
    fireEvent.blur(doc);
    await waitFor(() => expect(screen.getByText(/still stands/)).toBeTruthy());
    expect((screen.getByLabelText('Refund amount') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByText('Create Refund').closest('button') as HTMLButtonElement).disabled).toBe(true);
    refundSource = undefined;
  });
});

/* Each line says what it is for (chew 2 Nov 2026; plan 2026-11-02-voucher-line-purpose Task 3): no voucher-wide For;
   a line picks Unit, Project or Company, its picker sits beside it, the department tag follows, and the save sends
   each line's department with its unit or its project, never one the line no longer shows. */
describe('each line says what it is for', () => {
  const scanned = (lines: Array<{ description: string; amountSen: number }> = []) => render(
    <MemoryRouter initialEntries={[{
      pathname: '/scm/payment-vouchers/new',
      state: { billPrefill: {
        extraction: {
          vendorName: 'TENAGA NASIONAL BERHAD', vendorRegNo: null, documentKind: 'bill' as const,
          invoiceNumber: 'INV-77', invoiceDate: '2026-09-01', dueDate: null,
          currency: 'MYR', totalSen: 15000, sstSen: null, lines,
        },
        memory: { payeeName: 'TNB', debitAccountCode: '900-A002', purpose: 'OTHER', timesSeen: 3 },
      } },
    }]}><PaymentVoucherNew /></MemoryRouter>,
  );
  /* SOP 1.1 (chew 4 Nov 2026): each line picks its sub-department; a renovation one may name its brand's project or none. */
  const deptOf = (n: number) => screen.getByLabelText(`Line ${n} department`) as HTMLSelectElement;
  const setDept = (n: number, id: string) => fireEvent.change(deptOf(n), { target: { value: id } });
  const tag = (n: number) => screen.getByLabelText(`Line ${n} department tag`).textContent;
  const save = () => fireEvent.click(screen.getByText('Create Voucher').closest('button')!);
  const sent = () => mutateAsync.mock.calls[0]![0] as { lines: Array<Record<string, unknown>> } & Record<string, unknown>;

  test('there is no For switch; a line starts with no department and the save asks for one', async () => {
    mutateAsync.mockClear();
    scanned();
    expect(screen.queryByText('For *')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Line 1 for' })).toBeNull();
    expect(deptOf(1).value).toBe('');
    save();
    expect(await screen.findByText('Line 1: pick its department.')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  test('a half-typed line is named and its boxes marked, a blank one is left alone, and nothing is saved', async () => {
    mutateAsync.mockClear();
    scanned();
    setDept(1, 's-co');
    fireEvent.click(screen.getByLabelText('Add a line below line 1'));
    fireEvent.click(screen.getByLabelText('Add a line below line 2'));
    fireEvent.change(screen.getByLabelText('line 2 description'), { target: { value: 'PARKING' } });
    save();
    expect(await screen.findByText('Line 2: choose an account.')).toBeTruthy();
    expect(screen.getByText('Line 2: enter an amount above 0.')).toBeTruthy();
    expect(screen.queryByText(/^Line 3: /)).toBeNull();
    expect(screen.getByLabelText('line 2 amount').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('line 3 amount').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  test('Company saves Shared with no unit or project', async () => {
    mutateAsync.mockClear();
    scanned();
    setDept(1, 's-co');
    expect(tag(1)).toBe('Company');
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([expect.objectContaining({ department: 'shared', subDepartmentId: 's-co', unitId: null, projectId: null })]);
    expect('projectId' in sent()).toBe(false);
  });

  test('a Cleaning line with its unit saves Rental, the sub-department and the unit; without a unit it still saves', async () => {
    mutateAsync.mockClear();
    scanned();
    setDept(1, 's-cln');
    expect(tag(1)).toBe('Rental');
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'u-a31' } });
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([expect.objectContaining({ department: 'rental', subDepartmentId: 's-cln', unitId: 'u-a31', projectId: null })]);
    mutateAsync.mockClear();
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: '' } });
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([expect.objectContaining({ department: 'rental', subDepartmentId: 's-cln', unitId: null, projectId: null })]);
  });

  /* The account moves on the server (conts/unit-money.ts); the form says so and sends what was chosen. */
  test('an owner paid for a unit we only manage: the line says what it is taken from, for that unit alone', async () => {
    mutateAsync.mockClear();
    scanned([{ description: 'RENTAL DEC 2026', amountSen: 120000 }]);
    setDept(1, 's-gen');
    const box = screen.getByLabelText('line 1 amount').closest('[data-line]')!.querySelector('[data-land] input[role="combobox"]')!;
    fireEvent.focus(box);
    fireEvent.mouseDown(screen.getByText('550-0060 · Long term income'));
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'u-a31' } });
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'u-managed' } });
    expect(screen.getByRole('note').textContent).toBe('Taken from 405-0004 Rent collected for owners: we only manage this unit.');
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([expect.objectContaining({ debitAccountCode: '550-0060', unitId: 'u-managed' })]);
  });

  test('In-house Reno with no project saves: the brand\'s own cost', async () => {
    mutateAsync.mockClear();
    scanned();
    setDept(1, 's-tc');
    expect(tag(1)).toBe('Renovation');
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([expect.objectContaining({ department: 'supply', subDepartmentId: 's-tc', unitId: null, projectId: null })]);
  });

  test('two lines on two projects: a Dream Crafter project, and the company\'s own Rental project', async () => {
    mutateAsync.mockClear();
    scanned([{ description: 'TILES', amountSen: 10000 }, { description: 'PAINT', amountSen: 5000 }]);
    setDept(1, 's-dc');
    fireEvent.change(screen.getByLabelText('Line 1 project'), { target: { value: '7' } });
    setDept(2, 's-gen');
    fireEvent.change(screen.getByLabelText('Line 2 project'), { target: { value: '8' } });
    expect(tag(2)).toBe('Rental');
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines).toEqual([
      expect.objectContaining({ description: 'TILES', subDepartmentId: 's-dc', projectId: 7, department: 'supply', unitId: null }),
      expect.objectContaining({ description: 'PAINT', subDepartmentId: 's-gen', projectId: 8, department: 'rental', unitId: null }),
    ]);
    expect('projectId' in sent()).toBe(false);
  });

  test('a new line copies the line above; switching drops what no longer fits', async () => {
    mutateAsync.mockClear();
    scanned();
    setDept(1, 's-cln');
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'u-a31' } });
    /* A new line takes Cleaning and the same unit. */
    fireEvent.keyDown(screen.getByLabelText('line 1 amount'), { key: 'Insert' });
    expect(deptOf(2).value).toBe('s-cln');
    expect((screen.getByLabelText('Line 2 unit') as HTMLInputElement).value).toBe('u-a31');
    /* Insert still lands on the new line's account, not its unit field (that comes first on the line). */
    expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).not.toBe('Line 2 unit');
    expect((document.activeElement as HTMLElement | null)?.closest('[data-land]')).not.toBeNull();
    /* Renovation: the unit goes. */
    setDept(1, 's-tc');
    expect(screen.queryByLabelText('Line 1 unit')).toBeNull();
    setDept(1, 's-co');
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    /* Line 2 has no account or amount, so only line 1 goes. */
    expect(sent().lines).toEqual([expect.objectContaining({ department: 'shared', subDepartmentId: 's-co', unitId: null, projectId: null })]);
  });

  test('a copy carries each line\'s unit and project', async () => {
    mutateAsync.mockClear();
    copySourceDetail = {
      paymentVoucher: {
        id: 'pv-9', pv_number: 'PV-2608-009', payee_name: 'TNB', voucher_date: '2026-08-01',
        credit_account_code: '320-1000', notes: null, currency: 'MYR', exchange_rate: 1, purpose: 'OTHER',
      },
      lines: [
        { description: 'Aircon', debit_account_code: '900-A002', amount_sen: 45000, department: 'rental', unit_id: 'u-a31', project_id: null },
        { description: 'Tiles', debit_account_code: '900-A002', amount_sen: 20000, department: 'supply', unit_id: null, project_id: 7 },
        { description: 'Electricity', debit_account_code: '900-A002', amount_sen: 5000, department: 'shared', unit_id: null, project_id: null },
      ],
      allocations: [],
    };
    try {
      draw('/scm/payment-vouchers/new?copyFrom=pv-9');
      await waitFor(() => expect(screen.getByDisplayValue('Aircon')).toBeTruthy());
      save();
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
      expect(sent().lines).toEqual([
        expect.objectContaining({ department: 'rental', unitId: 'u-a31', projectId: null }),
        expect.objectContaining({ department: 'supply', unitId: null, projectId: 7 }),
        expect.objectContaining({ department: 'shared', unitId: null, projectId: null }),
      ]);
    } finally {
      copySourceDetail = undefined;
    }
  });

  test('an AP payment keeps its one project for the voucher, and no line For', async () => {
    mutateAsync.mockClear();
    draw('/scm/payment-vouchers/new?type=ap');
    expect(screen.queryByRole('radiogroup', { name: 'Line 1 for' })).toBeNull();
    fireEvent.focus(screen.getByLabelText(/Supplier \*/));
    fireEvent.mouseDown(screen.getByText('S001 · Foshan Chairs'));
    fireEvent.click(screen.getByLabelText('Pay 2990-PI-2609-001 in full'));
    fireEvent.click(screen.getByText('pick project 7'));
    fireEvent.click(screen.getByText('Create AP Payment'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().projectId).toBe(7);
  });
});

/* Finance splits a claim over projects by adding lines under it; those named no claim, and the claim came to its first
   line alone (chew, 17 Dec 2026: RM 6,400.72 of Mr Lim's claims became RM 1,719.12). */
describe('opened from claims: a line added pays what the line above it pays', () => {
  const claimLine = (staffReceiptId: string, sourceNo: string, amountSen: number, description: string) => ({
    description, amountSen, department: 'supply', unitId: null, projectId: null, subDepartmentId: 's-dc', accountCode: '900-A002', staffReceiptId, sourceNo,
  });
  const open = (...lines: Array<ReturnType<typeof claimLine>>) => {
    mutateAsync.mockClear();
    return render(
      <MemoryRouter initialEntries={[{ pathname: '/scm/payment-vouchers/new', state: { claimsPrefill: { payeeName: 'LIM WEI LIANG', notes: '', sources: lines.map((l) => l.sourceNo), lines } } }]}>
        <PaymentVoucherNew />
      </MemoryRouter>,
    );
  };
  const fill = (n: number, rm: string, project: string) => {
    const amount = screen.getByLabelText(`line ${n} amount`);
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: rm } });
    fireEvent.blur(amount);
    fireEvent.change(screen.getByLabelText(`Line ${n} project`), { target: { value: project } });
  };
  const account = (n: number) => {
    const box = screen.getByLabelText(`line ${n} amount`).closest('[data-line]')!.querySelector('[data-land] input[role="combobox"]')!;
    fireEvent.focus(box);
    fireEvent.mouseDown(screen.getAllByText('900-A002 · Advertisement').at(-1)!);
    fireEvent.blur(box);
  };
  const save = () => fireEvent.click(screen.getByText('Create Voucher').closest('button')!);
  const sent = () => mutateAsync.mock.calls[0]![0] as { lines: Array<{ amountSen: number; projectId: number | null }>; claimLinks?: Array<{ paymentRequestId: string | null; staffReceiptId: string | null }> };
  const pays = () => screen.queryAllByLabelText(/^Line \d+ pays$/).map((s) => (s as HTMLSelectElement).selectedOptions[0]!.textContent);

  test('one claim: its added lines are its own, and there is nothing to choose', async () => {
    open(claimLine('R1', 'CLM-2612-056', 44_330, 'TC-PO-2612-061'));
    fill(1, '120.00', '7');
    fireEvent.click(screen.getByLabelText('Add a line below line 1'));
    account(2);
    fill(2, '323.30', '8');
    expect(pays()).toEqual([]);
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines.map((l) => [l.amountSen, l.projectId])).toEqual([[12_000, 7], [32_330, null]]);
    expect(sent().claimLinks).toEqual([{ paymentRequestId: null, staffReceiptId: 'R1' }, { paymentRequestId: null, staffReceiptId: 'R1' }]);
  });

  test('several: each line says which it pays; one added under a line takes its claim, one at the end the last, and each can be changed', async () => {
    open(claimLine('R1', 'CLM-2612-056', 44_330, 'TC-PO-2612-061'), claimLine('R2', 'CLM-2612-058', 195_200, 'TC-PO-2612-063'));
    expect(pays()).toEqual(['Pays CLM-2612-056', 'Pays CLM-2612-058']);
    fill(1, '120.00', '7');
    fireEvent.click(screen.getByLabelText('Add a line below line 1'));
    fill(2, '323.30', '7');
    fireEvent.keyDown(screen.getByLabelText('line 3 amount'), { key: 'Enter' });
    fill(4, '10.00', '7');
    expect(pays()).toEqual(['Pays CLM-2612-056', 'Pays CLM-2612-056', 'Pays CLM-2612-058', 'Pays CLM-2612-058']);
    /* An amount with no account yet: asked for, never left off the voucher. */
    save();
    expect(await screen.findByText('Line 2: choose an account.')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
    account(2);
    account(4);
    /* The last line is the first claim's after all; a wrong choice goes back. */
    const last = screen.getByLabelText('Line 4 pays');
    fireEvent.change(last, { target: { value: 'R1' } });
    expect(pays()[3]).toBe('Pays CLM-2612-056');
    fireEvent.change(screen.getByLabelText('Line 3 pays'), { target: { value: 'R1' } });
    fireEvent.change(screen.getByLabelText('Line 3 pays'), { target: { value: 'R2' } });
    save();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(sent().lines.map((l) => l.amountSen)).toEqual([12_000, 32_330, 195_200, 1_000]);
    expect(sent().claimLinks?.map((l) => l.staffReceiptId)).toEqual(['R1', 'R1', 'R2', 'R1']);
  });
});
