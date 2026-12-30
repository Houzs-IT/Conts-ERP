/* PaymentVoucherDetail — Edit on a DRAFT AP Payment (owner 2026-09-08, on a
   rejected voucher whose bill was an AP invoice: 当我 reject ap payment 后, 他的
   edit 不是退回去 knock pi? 而是这样? → 做). The Edit used to show the plain
   voucher's line editor (a "Settle 1 invoice(s)" line demanding a debit
   account) and a picker of purchase invoices only, so the AP invoice the
   voucher paid was "no outstanding purchase invoices" and could not be
   re-knocked. Now the Edit IS the AP form PV New shows: no typed lines, both
   invoice kinds with the knock-off prefilled, a prepay box, the total
   following ticks + prepay, and the one AP-control line written on save. */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';

/* Hoisted with the mocks that read them (vi.mock factories run before the
   file's own consts exist). */
const { updateAsync, linesAsync, checkAsync, idle, DETAIL, shown, notifyMock, seen } = vi.hoisted(() => {
  const updateAsync = vi.fn(async (_b: Record<string, unknown>) => ({ ok: true }));
  const checkAsync = vi.fn(async (_id: string): Promise<unknown> => ({ ok: true }));
  const linesAsync = vi.fn(async (_b: Record<string, unknown>) => ({ ok: true, changed: 1, journal: { id: 'je-1', jeNo: 'JE-2611-0100', rewritten: true } }));
  const idle = () => ({ mutateAsync: vi.fn(async () => ({ ok: true })), isPending: false });
  /* The rejected voucher as prod holds it: its formal number kept, every mark
     cleared, ONE stored line on the Other Creditor control, one AP-invoice
     allocation. */
  const DETAIL = {
    paymentVoucher: {
      id: 'pv-9', pv_number: '2990-HPV-2609-009', status: 'DRAFT', purpose: 'SUPPLIER_PAYMENT',
      supplier_id: 'sup-meta', payee_name: 'META PLATFORM IRELAND LIMITED', credit_account_code: '310-0020',
      voucher_date: '2026-09-08', total_sen: 1007742, currency: 'MYR', exchange_rate: 1, notes: null,
      submitted_at: null, checked_at: null, approved_at: null, company_id: 2,
    },
    lines: [{ id: 'l1', line_no: 1, description: 'Settle 1 invoice(s) — META PLATFORM IRELAND LIMITED', debit_account_code: '405-0000', amount_sen: 1007742 }],
    allocations: [{ id: 'a1', kind: 'API', apInvoiceId: 'api-meta', invoiceNumber: '2990-API-2609-004', supplierInvoiceRef: 'META-SEP', invoiceDate: '2026-09-01', amountSen: 1007742, status: 'POSTED' }],
  };
  /* What the page loads: the AP payment above unless a test swaps it. */
  const shown: { detail: Record<string, unknown> } = { detail: DETAIL };
  const notifyMock = vi.fn();
  /* What the line's paperclip, the print preview and the bills' files were given. */
  const seen: { also: unknown[]; rows: Array<{ label: string; value: ReactNode }>; print: ((a: string) => unknown) | null; pdf: ReturnType<typeof vi.fn>; billFails: boolean } = { also: [], rows: [], print: null, pdf: vi.fn(async () => undefined), billFails: false };
  return { updateAsync, linesAsync, checkAsync, idle, DETAIL, shown, notifyMock, seen };
});
/* Conts (finance phase 1.5): the project field reads its own queries; it says here which project it shows and whether
   it can be changed. */
vi.mock('../../conts/ProjectLimitField', () => ({
  ProjectLimitField: ({ projectId, disabled }: { projectId: number | null; disabled?: boolean }) => <span>{`Voucher project ${projectId ?? 'none'}${disabled ? ' (read-only)' : ''}`}</span>,
}));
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
  UnitPicker: ({ value, onChange, ariaLabel }: { value: string | null; onChange: (v: string | null) => void; ariaLabel: string }) => <input aria-label={ariaLabel} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />,
  ProjectPicker: ({ value, onChange, ariaLabel }: { value: number | null; onChange: (v: number | null) => void; ariaLabel: string }) => <input aria-label={ariaLabel} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} />,
  UnitName: ({ id }: { id: string | null }) => <>{id ? `unit ${id}` : null}</>,
  ProjectName: ({ id }: { id: number | null }) => <>{id != null ? `project ${id}` : null}</>,
}));
vi.mock('../../conts/projectLimitQueries', () => ({
  useProjectOptions: () => ({ data: { projects: [
    { id: 7, code: 'RN-7', name: 'ASTER HILL A-08-11', funding: 'customer', internal_department: null },
    { id: 8, code: 'RN-8', name: 'OWN UNIT B-2-3', funding: 'internal', internal_department: 'rental' },
  ] } }),
  /* The unit list, with the contracts a line's note goes by (UnitMoneyNote.tsx): u-managed is one we only manage. */
  useUnitOptions: () => ({ data: { units: [{ id: 'u-managed', building: 'MAPLE', unitNumber: 'Z-12-03', contracts: [{ kind: 'managed', startsOn: '2026-01-01', endsOn: null, current: true }] }] } }),
}));
vi.mock('../../components/doc-attachments/DocAttachments', () => ({ LineFilesButton: ({ also }: { also?: unknown[] }) => { seen.also = also ?? []; return null; }, DocAttachments: () => null }));
vi.mock('../../lib/docRef', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/docRef')>()), useDocNumberInAddress: () => undefined }));
vi.mock('../../vendor/scm/lib/payment-voucher-queries', async (importOriginal) => ({
  /* The real constants stay (PV_FILE_ACCEPT for the files card); only the hooks are stubbed. */
  ...(await importOriginal<typeof import('../../vendor/scm/lib/payment-voucher-queries')>()),
  usePaymentVoucherDetail: () => ({ data: shown.detail, isLoading: false }),
  useUpdatePaymentVoucher: () => ({ mutateAsync: updateAsync, isPending: false }),
  useUpdatePvLines: () => ({ mutateAsync: linesAsync, isPending: false }),
  useCancelPaymentVoucher: idle, useSubmitPaymentVoucher: idle, useWithdrawPaymentVoucher: idle,
  useCheckPaymentVoucher: () => ({ mutateAsync: checkAsync, isPending: false }), useApprovePaymentVoucher: idle, usePostNowPaymentVoucher: idle, useRejectPaymentVoucher: idle, usePostPaymentVoucher: idle,
  useApplyAdvance: idle, useUploadPvFile: idle, useDeletePvFile: idle, useReorderPvFiles: idle,
  useSupplierAdvances: () => ({ data: { advances: [], totalRemainingSen: 0 }, isLoading: false }),
  usePvFiles: () => ({ data: { files: [] }, isLoading: false, refetch: async () => ({ data: { files: [] } }) }),
  fetchPvFileBlobUrl: async () => ({ url: '', contentType: '' }),
  usePvReservations: () => ({ data: { byPi: {}, byApInvoice: {}, holders: {} }, isLoading: false }),
  NO_RESERVATIONS: { byPi: {}, byApInvoice: {}, holders: {} },
}));
/* The AP invoices (non-stock bills): META's, and another supplier's that must
   stay off this voucher's picker. */
vi.mock('../../vendor/scm/lib/ap-invoice-queries', () => ({
  useApInvoices: () => ({ data: { rows: [
    { kind: 'API', id: 'api-meta', invoiceNumber: '2990-API-2609-004', supplierId: 'sup-meta', supplierCode: '405-M001', supplierName: 'META PLATFORM IRELAND LIMITED', supplierInvoiceRef: 'META-SEP', invoiceDate: '2026-09-01', dueDate: null, currency: 'MYR', totalSen: 1007742, paidSen: 0, outstandingSen: 1007742, status: 'POSTED' },
    { kind: 'API', id: 'api-other', invoiceNumber: '2990-API-2609-777', supplierId: 'sup-x', supplierCode: '405-X001', supplierName: 'SOMEONE ELSE', supplierInvoiceRef: null, invoiceDate: '2026-09-02', dueDate: null, currency: 'MYR', totalSen: 5000, paidSen: 0, outstandingSen: 5000, status: 'POSTED' },
  ] }, isLoading: false }),
  /* The META bill carries the supplier's PDF; the voucher shows it (finance, 18 Dec 2026). */
  useFilesOfApInvoices: (ids: string[]) => ids.map((id) => (seen.billFails
    ? { data: undefined, isError: true, refetch: async () => ({ data: undefined }) }
    : { isError: false, data: { files: id === 'api-meta'
      ? [{ id: 'f-meta', file_name: 'META-SEP invoice.pdf', mime: 'application/pdf', size_bytes: 1200, sort_no: 1, created_at: '2026-09-01T00:00:00Z' }]
      : [] } })),
  fetchApInvoiceFileBlobUrl: vi.fn(async () => ({ url: 'blob:x', contentType: 'application/pdf' })),
}));
vi.mock('../../vendor/scm/lib/purchase-invoice-queries', () => ({
  usePurchaseInvoices: () => ({ data: { purchaseInvoices: [] }, isLoading: false }),
  useSupplierPayablePis: () => ({ data: { purchaseInvoices: [] }, isLoading: false }),
}));
vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  useSuppliers: () => ({ data: [{ id: 'sup-meta', code: '405-M001', name: 'META PLATFORM IRELAND LIMITED', currency: 'MYR' }], isLoading: false }),
  useSupplierDetail: () => ({ data: { supplier: { id: 'sup-meta', currency: 'MYR' } } }),
}));
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  useAccounts: () => ({ data: { accounts: [
    { account_code: '310-0020', account_name: 'CASH AT BANK - HLBB', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true },
    { account_code: '400-0000', account_name: 'ACCOUNT PAYABLE', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false },
    { account_code: '405-0000', account_name: 'OTHER CREDITOS', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false },
    { account_code: '900-A002', account_name: 'Advertisement', account_type: 'EXPENSE', parent_code: null, is_active: true, acc_money: false },
    { account_code: '405-0004', account_name: 'RENT COLLECTED FOR OWNERS', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false },
    { account_code: '550-0060', account_name: 'LONG TERM INCOME', account_type: 'INCOME', parent_code: null, is_active: true, acc_money: false },
  ] }, isLoading: false }),
  useAccountRoles: () => ({ data: { roles: { AP: '400-0000', AP_OTHER: '405-0000', AR: '300-0000', BANK_DEFAULT: '310-0020' }, overridden: {} }, isLoading: false }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => notifyMock }));
vi.mock('./EntityHistoryPanel', () => ({ EntityHistoryPanel: () => null }));
vi.mock('../../components/scm/PrintPreviewModal', () => ({
  PrintPreviewModal: ({ rows }: { rows: typeof seen.rows }) => { seen.rows = rows; return null; },
  usePrintPreview: (deliver: (a: string) => unknown) => { seen.print = deliver; return { open: false, close: () => {}, openPreview: () => {} }; },
  useOpenPrintPreviewFromUrl: () => {},
}));

vi.mock('../../vendor/scm/lib/payment-voucher-pdf', () => ({ generatePaymentVoucherPdf: seen.pdf, withLineTargets: (l: unknown) => l }));

import { PaymentVoucherDetail } from './PaymentVoucherDetail';

const draw = (url = '/scm/payment-vouchers/pv-9?edit=1') => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/scm/payment-vouchers/:id" element={<PaymentVoucherDetail />} /></Routes>
  </MemoryRouter>,
);

describe('Edit on a DRAFT AP Payment is the AP form, not the plain voucher\'s', () => {
  test('no line editor; the supplier\'s AP invoice is on the picker with its knock-off prefilled; a prepay adds to the total; Save writes the one AP-control line and the allocation', async () => {
    updateAsync.mockClear();
    draw();
    await waitFor(() => expect(screen.getByText(/One line, written by the system on save/)).toBeTruthy());
    /* The plain voucher's editor is gone — no debit account to pick, no line to add. */
    expect(screen.queryByText('Add another line')).toBeNull();
    expect(screen.queryByText('Account *')).toBeNull();
    expect(screen.getByText('Lines (1)')).toBeTruthy();

    /* The AP invoice (not a purchase invoice) is listed, marked, prefilled at
       what the voucher already applies; another supplier's stays off. */
    expect(screen.getByText('2990-API-2609-004')).toBeTruthy();
    expect(screen.queryByText('2990-API-2609-777')).toBeNull();
    expect(screen.queryByText(/no outstanding purchase invoices/)).toBeNull();
    expect((screen.getByLabelText('Pay 2990-API-2609-004 in full') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Apply to 2990-API-2609-004') as HTMLInputElement).value).toBe('10,077.42');
    expect(screen.getByText('Applying RM 10,077.42 = RM 10,077.42')).toBeTruthy();

    /* A prepay rides the same voucher; the total follows ticks + prepay. */
    const prepay = screen.getByLabelText('Prepay amount') as HTMLInputElement;
    fireEvent.focus(prepay);
    fireEvent.change(prepay, { target: { value: '100' } });
    fireEvent.blur(prepay);
    expect(screen.getByText('Applying RM 10,077.42 + prepay RM 100.00 = RM 10,177.42')).toBeTruthy();
    expect(screen.getByText(/Books: Dr 405-0000 Account Payable RM 10,177\.42 \(incl\. prepay RM 100\.00\)/)).toBeTruthy();

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
    expect(updateAsync.mock.calls[0]![0]).toMatchObject({
      id: 'pv-9', purpose: 'SUPPLIER_PAYMENT', supplierId: 'sup-meta', creditAccountCode: '310-0020',
      lines: [{ debitAccountCode: '405-0000', amountSen: 1017742, description: 'Settle 1 invoice(s) + prepay 100.00 — META PLATFORM IRELAND LIMITED' }],
      allocations: [{ apInvoiceId: 'api-meta', amountSen: 1007742 }],
    });
  });

  test('unticking the invoice leaves only the prepay — nothing is knocked off, the line is the prepay alone', async () => {
    updateAsync.mockClear();
    draw();
    await waitFor(() => expect(screen.getByLabelText('Pay 2990-API-2609-004 in full')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Pay 2990-API-2609-004 in full'));
    expect(screen.getByText('Applying RM 0.00 = RM 0.00')).toBeTruthy();
    const prepay = screen.getByLabelText('Prepay amount') as HTMLInputElement;
    fireEvent.focus(prepay);
    fireEvent.change(prepay, { target: { value: '2500' } });
    fireEvent.blur(prepay);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
    expect(updateAsync.mock.calls[0]![0]).toMatchObject({
      lines: [{ debitAccountCode: '405-0000', amountSen: 250000, description: 'prepay 2500.00 — META PLATFORM IRELAND LIMITED' }],
      allocations: [],
    });
  });
});

/* Each line says what it is for (chew 2 Nov 2026; plan 2026-11-02-voucher-line-purpose Task 3). An older Mixed voucher
   (made with the voucher-wide For) opens line by line as Unit, Project or Company and, saved untouched, sends back each
   line's department, unit and project; the read-only view shows each line's tag and its unit or project. */
describe('a plain voucher: each line says what it is for', () => {
  const MIXED = {
    paymentVoucher: {
      id: 'pv-9', pv_number: '2990-HPV-2610-021', status: 'DRAFT', purpose: 'OTHER',
      supplier_id: null, payee_name: 'ACE HARDWARE', credit_account_code: '310-0020',
      voucher_date: '2026-10-21', total_sen: 35000, currency: 'MYR', exchange_rate: 1, notes: null,
      submitted_at: null, checked_at: null, approved_at: null, company_id: 2,
    },
    lines: [
      { id: 'm1', line_no: 1, description: 'Aircon service', debit_account_code: '900-A002', amount_sen: 20000, department: 'rental', unit_id: 'u-a31', project_id: null },
      { id: 'm2', line_no: 2, description: 'Tiles', debit_account_code: '900-A002', amount_sen: 10000, department: 'supply', unit_id: null, project_id: 7 },
      { id: 'm3', line_no: 3, description: 'Stationery', debit_account_code: '900-A002', amount_sen: 5000, department: 'shared', unit_id: null, project_id: null },
    ],
    allocations: [],
  };

  test('there is no For switch; the lines load as Unit, Project and Company and save unchanged', async () => {
    shown.detail = MIXED;
    updateAsync.mockClear();
    try {
      draw();
      await waitFor(() => expect(screen.getByLabelText('Line 1 department')).toBeTruthy());
      expect(screen.queryByText('For *')).toBeNull();
      expect(screen.queryByRole('radio', { name: 'Mixed' })).toBeNull();
      expect((screen.getByLabelText('Line 1 unit') as HTMLInputElement).value).toBe('u-a31');
      expect((screen.getByLabelText('Line 2 project') as HTMLInputElement).value).toBe('7');
      expect(['Line 1 department tag', 'Line 2 department tag', 'Line 3 department tag'].map((l) => screen.getByLabelText(l).textContent))
        .toEqual(['Rental', 'Renovation', 'Company']);
      /* No voucher-wide project on a plain voucher. */
      expect(screen.queryByText(/Voucher project/)).toBeNull();
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
      const body = updateAsync.mock.calls[0]![0] as { lines: Array<Record<string, unknown>> } & Record<string, unknown>;
      expect(body.lines).toEqual([
        expect.objectContaining({ description: 'Aircon service', department: 'rental', unitId: 'u-a31', projectId: null }),
        expect.objectContaining({ description: 'Tiles', department: 'supply', unitId: null, projectId: 7 }),
        expect.objectContaining({ description: 'Stationery', department: 'shared', unitId: null, projectId: null }),
      ]);
      expect('projectId' in body).toBe(false);
      /* It pays no request and no claim. */
      expect('claimLinks' in body).toBe(false);
    } finally {
      shown.detail = DETAIL;
    }
  });

  /* Walk W5-18: Edit offered every account as Paid From, then the save refused "1010 ... is not a bank / cash account". */
  test('Edit offers only money accounts as Paid From, as the new voucher does', async () => {
    shown.detail = MIXED;
    try {
      draw();
      const paidFrom = await screen.findByLabelText(/Paid from/) as HTMLInputElement;
      fireEvent.focus(paidFrom);
      expect(screen.getByText('310-0020 · CASH AT BANK - HLBB')).toBeTruthy();
      expect(screen.queryByText(/400-0000/)).toBeNull();
      expect(screen.queryByText(/900-A002 · Advertisement/)).toBeNull();
    } finally {
      shown.detail = DETAIL;
    }
  });

  /* Review 2 Nov 2026: before this change a voucher's one project was stamped on every line, and a Rental line's unit
     was optional. Such a voucher opened and saved without touching its lines must send every line back as it was. */
  test('an older voucher with its project on every line saves every line unchanged; no unit or project is asked for', async () => {
    shown.detail = { ...MIXED, lines: [
      { id: 's1', line_no: 1, description: 'Aircon service', debit_account_code: '900-A002', amount_sen: 20000, department: 'rental', unit_id: 'u-a31', project_id: 7 },
      { id: 's2', line_no: 2, description: 'Paint', debit_account_code: '900-A002', amount_sen: 10000, department: 'rental', unit_id: null, project_id: 7 },
      { id: 's3', line_no: 3, description: 'Stationery', debit_account_code: '900-A002', amount_sen: 3000, department: 'shared', unit_id: null, project_id: 7 },
      { id: 's4', line_no: 4, description: 'Tiles', debit_account_code: '900-A002', amount_sen: 2000, department: 'supply', unit_id: null, project_id: null },
    ] };
    updateAsync.mockClear();
    try {
      draw();
      await waitFor(() => expect(screen.getByLabelText('Line 1 department')).toBeTruthy());
      expect(['Line 1 department tag', 'Line 2 department tag', 'Line 3 department tag', 'Line 4 department tag'].map((l) => screen.getByLabelText(l).textContent))
        .toEqual(['Rental', 'Rental', 'Company', 'Renovation']);
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
      const body = updateAsync.mock.calls[0]![0] as { lines: Array<Record<string, unknown>> };
      expect(body.lines.map((l) => [l.department, l.unitId, l.projectId])).toEqual([
        ['rental', 'u-a31', 7], ['rental', null, 7], ['shared', null, 7], ['supply', null, null],
      ]);
    } finally {
      shown.detail = DETAIL;
    }
  });

  test('a Unit line may leave its unit empty: a Rental general cost (SOP 3.2)', async () => {
    shown.detail = MIXED;
    updateAsync.mockClear();
    try {
      draw();
      await waitFor(() => expect(screen.getByLabelText('Line 1 unit')).toBeTruthy());
      fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: '' } });
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
      const body = updateAsync.mock.calls[0]![0] as { lines: Array<Record<string, unknown>> };
      expect(body.lines[0]).toEqual(expect.objectContaining({ department: 'rental', unitId: null, projectId: null }));
    } finally {
      shown.detail = DETAIL;
    }
  });

  test('the read-only view shows each line\'s tag and its unit or project', async () => {
    shown.detail = MIXED;
    try {
      draw('/scm/payment-vouchers/pv-9');
      await waitFor(() => expect(screen.getByText('Aircon service')).toBeTruthy());
      const row = (text: string) => screen.getByText(text).closest('tr')!.textContent ?? '';
      expect(row('Aircon service')).toContain('Rental');
      expect(row('Aircon service')).toContain('unit u-a31');
      expect(row('Tiles')).toContain('Renovation');
      expect(row('Tiles')).toContain('project 7');
      expect(row('Stationery')).toContain('Company');
      expect(screen.queryByText(/Voucher project/)).toBeNull();
    } finally {
      shown.detail = DETAIL;
    }
  });

  test('an AP payment still shows its one project, read-only', async () => {
    shown.detail = { ...DETAIL, lines: DETAIL.lines.map((l) => ({ ...l, department: 'supply', project_id: 7 })) };
    try {
      draw('/scm/payment-vouchers/pv-9');
      await waitFor(() => expect(screen.getByText('Voucher project 7 (read-only)')).toBeTruthy());
      expect(screen.queryByLabelText('Line 1 department')).toBeNull();
    } finally {
      shown.detail = DETAIL;
    }
  });

  /* chew 11 Nov 2026: an AP payment over invoices of two projects is split over them, line by line. */
  const SPLIT = {
    ...DETAIL,
    lines: [
      { ...DETAIL.lines[0]!, department: 'supply', project_id: 175, amount_sen: 900000 },
      { ...DETAIL.lines[0]!, id: 'l2', line_no: 2, department: 'supply', project_id: 324, amount_sen: 107742 },
    ],
  };

  test('an AP payment split over two projects says so, instead of showing one project', async () => {
    shown.detail = SPLIT;
    try {
      draw('/scm/payment-vouchers/pv-9');
      await waitFor(() => expect(screen.getByText('Split over 2 projects, as the invoices are — see the lines')).toBeTruthy());
      expect(screen.queryByText(/Voucher project/)).toBeNull();
    } finally {
      shown.detail = DETAIL;
    }
  });

  test('editing a split AP payment sends no project, so the server splits it again', async () => {
    shown.detail = SPLIT;
    updateAsync.mockClear();
    try {
      draw();
      await waitFor(() => expect(screen.getByText('Voucher project none')).toBeTruthy());
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
      expect(updateAsync.mock.calls[0]![0]).toMatchObject({ projectId: null, allocations: [{ apInvoiceId: 'api-meta', amountSen: 1007742 }] });
    } finally {
      shown.detail = DETAIL;
    }
  });
});

/* Edit lines (chew, 2 Dec 2026: 我要什么阶段都可以改): a posted voucher's lines change what they are for, never their
   amounts; a supplier payment's only their descriptions. The server rewrites the journal entry in place. */
describe('Edit lines on a posted voucher', () => {
  const POSTED = {
    paymentVoucher: {
      id: 'pv-9', pv_number: '2990-HPV-2611-050', status: 'POSTED', purpose: 'OTHER',
      supplier_id: null, payee_name: 'ACE HARDWARE', credit_account_code: '310-0020',
      voucher_date: '2026-11-20', total_sen: 30000, currency: 'MYR', exchange_rate: 1, notes: null,
      submitted_at: '2026-11-20T01:00:00Z', checked_at: '2026-11-20T02:00:00Z', approved_at: '2026-11-20T03:00:00Z', company_id: 2,
    },
    lines: [
      { id: 'p1', line_no: 1, description: 'Aircon service', debit_account_code: '900-A002', amount_sen: 20000, department: 'rental', unit_id: 'u-a31', project_id: null },
      { id: 'p2', line_no: 2, description: 'Tiles', debit_account_code: '900-A002', amount_sen: 10000, department: 'supply', unit_id: null, project_id: 7 },
    ],
    allocations: [],
  };

  test('its amounts stay; the save sends each line by its number, with what it is for', async () => {
    shown.detail = POSTED;
    linesAsync.mockClear();
    try {
      draw('/scm/payment-vouchers/pv-9');
      fireEvent.click(await screen.findByText('Edit lines'));
      expect(screen.queryByLabelText('line 1 amount')).toBeNull();
      fireEvent.change(screen.getAllByLabelText('Description')[0]!, { target: { value: 'Aircon service, A-31-05' } });
      fireEvent.click(screen.getByText('Save lines'));
      await waitFor(() => expect(linesAsync).toHaveBeenCalledTimes(1));
      const arg = linesAsync.mock.calls[0]![0] as { id: string; lines: Array<Record<string, unknown>> };
      expect(arg.id).toBe('pv-9');
      expect(arg.lines).toEqual([
        expect.objectContaining({ lineNo: 1, description: 'Aircon service, A-31-05', debitAccountCode: '900-A002', unitId: 'u-a31', projectId: null }),
        expect.objectContaining({ lineNo: 2, description: 'Tiles', debitAccountCode: '900-A002', unitId: null, projectId: 7 }),
      ]);
      expect(arg.lines.some((l) => 'amountSen' in l)).toBe(false);
    } finally {
      shown.detail = DETAIL;
    }
  });

  test('its unit is one we only manage: the line says what it will be taken from, by the voucher\'s own day', async () => {
    const owner = (day: string) => ({ ...POSTED, paymentVoucher: { ...POSTED.paymentVoucher, voucher_date: day }, lines: [{ ...POSTED.lines[0]!, description: 'RENTAL DEC 2026', debit_account_code: '550-0060', unit_id: 'u-managed' }] });
    linesAsync.mockClear();
    try {
      shown.detail = owner('2026-10-05'); // before November 2026: as it was typed
      const { unmount } = draw('/scm/payment-vouchers/pv-9');
      fireEvent.click(await screen.findByText('Edit lines'));
      expect(screen.queryByRole('note')).toBeNull();
      unmount();
      shown.detail = owner('2026-12-04');
      draw('/scm/payment-vouchers/pv-9');
      fireEvent.click(await screen.findByText('Edit lines'));
      expect(screen.getByRole('note').textContent).toBe('Taken from 405-0004 RENT COLLECTED FOR OWNERS: we only manage this unit.');
      fireEvent.click(screen.getByText('Save lines'));
      await waitFor(() => expect(linesAsync).toHaveBeenCalledTimes(1));
      expect((linesAsync.mock.calls[0]![0] as { lines: unknown[] }).lines).toEqual([expect.objectContaining({ debitAccountCode: '550-0060', unitId: 'u-managed' })]);
    } finally {
      shown.detail = DETAIL;
    }
  });

  test("a supplier payment's lines send only their descriptions", async () => {
    shown.detail = { ...DETAIL, paymentVoucher: { ...DETAIL.paymentVoucher, status: 'POSTED', submitted_at: '2026-09-08T01:00:00Z', checked_at: '2026-09-08T02:00:00Z', approved_at: '2026-09-08T03:00:00Z' } };
    linesAsync.mockClear();
    try {
      draw('/scm/payment-vouchers/pv-9');
      fireEvent.click(await screen.findByText('Edit lines'));
      fireEvent.click(screen.getByText('Save lines'));
      await waitFor(() => expect(linesAsync).toHaveBeenCalledTimes(1));
      const arg = linesAsync.mock.calls[0]![0] as { lines: Array<Record<string, unknown>> };
      expect(arg.lines).toEqual([{ lineNo: 1, description: 'Settle 1 invoice(s) — META PLATFORM IRELAND LIMITED' }]);
    } finally {
      shown.detail = DETAIL;
    }
  });
});

/* A voucher Paid made on the Unit report (chew, 23 Dec 2026): a line for each unit, as it was owed. */
describe('a voucher that pays owners', () => {
  test('is not edited or copied, also when opened to edit; it can still be cancelled', async () => {
    shown.detail = { ...DETAIL, paymentVoucher: { ...DETAIL.paymentVoucher, owner_month: '2026-11', owner_kind: 'PS' } };
    try {
      draw();
      expect(await screen.findByText(/^Made by Paid on the Unit report of 2026-11/)).toBeTruthy();
      for (const name of ['Edit', 'Save', 'Copy as new']) expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    } finally {
      shown.detail = DETAIL;
    }
  });
});

/* One voucher for several claims (chew, 17 Dec 2026: a line added on a saved draft named no claim, and the claim came out
   smaller by its amount). */
describe('a voucher for several claims', () => {
  const part = (id: string, n: number, amount_sen: number, staff_receipt_id: string | null, over: Record<string, unknown> = {}) => ({
    id, line_no: n, description: `Part ${n}`, debit_account_code: '900-A002', amount_sen, department: 'supply', sub_department_id: 's-dc', unit_id: null, project_id: 7,
    payment_request_id: null, staff_receipt_id, ...over,
  });
  const FOR_TWO = {
    paymentVoucher: { ...DETAIL.paymentVoucher, pv_number: 'TC-Draft-2612-330', purpose: 'OTHER', supplier_id: null, payee_name: 'LIM WEI LIANG', total_sen: 75_000 },
    lines: [part('c1', 1, 12_000, 'R1'), part('c2', 2, 43_000, 'R2'), part('c3', 3, 20_000, 'R2')],
    allocations: [], lineSources: { c1: 'CLM-2612-056', c2: 'CLM-2612-058', c3: 'CLM-2612-058' },
  };
  const pays = () => screen.queryAllByLabelText(/^Line \d+ pays$/).map((s) => (s as HTMLSelectElement).selectedOptions[0]!.textContent);
  const links = () => (updateAsync.mock.calls[0]![0] as { claimLinks?: Array<{ staffReceiptId: string | null }> }).claimLinks?.map((l) => l.staffReceiptId);
  const on = async (detail: Record<string, unknown>, run: () => Promise<void>) => {
    shown.detail = detail;
    updateAsync.mockClear();
    notifyMock.mockClear();
    try { await run(); } finally { shown.detail = DETAIL; }
  };

  test('each line says the claim it pays; a voucher for one says nothing', () => on(FOR_TWO, async () => {
    const { unmount } = draw('/scm/payment-vouchers/pv-9');
    const row = async (text: string) => (await screen.findByText(text)).closest('tr')!.textContent;
    expect(await row('Part 1')).toContain('Pays CLM-2612-056');
    expect(await row('Part 3')).toContain('Pays CLM-2612-058');
    unmount();
    shown.detail = { ...FOR_TWO, lines: FOR_TWO.lines.slice(1) };
    draw('/scm/payment-vouchers/pv-9');
    expect(await row('Part 3')).not.toContain('Pays');
  }));

  test('a line added under another pays its claim, and is never left out for want of an account', () => on(FOR_TWO, async () => {
    draw();
    fireEvent.click(await screen.findByLabelText('Add a line below line 1'));
    expect(pays()).toEqual(['Pays CLM-2612-056', 'Pays CLM-2612-056', 'Pays CLM-2612-058', 'Pays CLM-2612-058']);
    const amount = screen.getByLabelText('line 2 amount');
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '323.30' } });
    fireEvent.blur(amount);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Choose each line's account" })));
    expect(updateAsync).not.toHaveBeenCalled();
    const box = amount.closest('div[class*="row"]')!.querySelector('input[role="combobox"]')!;
    fireEvent.focus(box);
    fireEvent.mouseDown(screen.getByText('900-A002 · Advertisement'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
    expect(links()).toEqual(['R1', 'R1', 'R2', 'R2']);
  }));

  test('a draft saved before this: its line naming none is the one above\'s', () => on({ ...FOR_TWO, lines: [FOR_TWO.lines[0]!, part('old', 2, 32_330, null), FOR_TWO.lines[1]!] }, async () => {
    draw();
    await screen.findByLabelText('Line 1 pays');
    expect(pays()).toEqual(['Pays CLM-2612-056', 'Pays CLM-2612-056', 'Pays CLM-2612-058']);
    fireEvent.change(screen.getByLabelText('Line 2 pays'), { target: { value: 'R2' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
    expect(links()).toEqual(['R1', 'R2', 'R2']);
  }));
});

describe('the bills a voucher pays bring their files', () => {
  test('a linked AP invoice\'s file is in the voucher\'s one Files card, view only, and under the line\'s paperclip', async () => {
    draw('/scm/payment-vouchers/pv-9');
    await waitFor(() => expect(screen.getByText('META-SEP invoice.pdf')).toBeTruthy());
    expect(screen.getByText(/from AP invoice 2990-API-2609-004 · PDF/)).toBeTruthy();
    expect(screen.getAllByText('Files')).toHaveLength(1);
    expect(screen.getByText('1 file')).toBeTruthy();
    expect(screen.queryByText(/No files yet/)).toBeNull();
    expect(screen.queryByLabelText('Remove META-SEP invoice.pdf')).toBeNull();
    expect(seen.also).toMatchObject([{ id: 'ev-f-meta', readOnly: true, from: 'AP invoice 2990-API-2609-004', home: { type: 'ap_invoice', id: 'api-meta' } }]);
  });

  test('the print takes the bill\'s file though the voucher has none of its own', async () => {
    seen.pdf.mockClear();
    draw('/scm/payment-vouchers/pv-9');
    await waitFor(() => expect(screen.getByText('META-SEP invoice.pdf')).toBeTruthy());
    render(<>{seen.rows.find((r) => r.label === 'Files')!.value}</>);
    expect((screen.getByLabelText('Include attached files in the print') as HTMLInputElement).checked).toBe(true);
    await seen.print!('print');
    expect(seen.pdf.mock.calls[0]![4]).toMatchObject({ withFilesOf: 'pv-9' });
  });

  test('a bill whose files cannot be read is said, and nothing prints without them', async () => {
    seen.pdf.mockClear(); notifyMock.mockClear(); seen.billFails = true;
    try {
      draw('/scm/payment-vouchers/pv-9');
      await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/AP invoice 2990-API-2609-004 could not be loaded/));
      await seen.print!('print');
      expect(seen.pdf).not.toHaveBeenCalled();
      expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('nothing was printed') }));
    } finally { seen.billFails = false; }
  });
});

/* Walk W5-17 (owner, 26 Dec 2026): the refusal named a page no menu had, with no way there. */
describe('a Check refused for a bank with no voucher letter', () => {
  test('says why and offers Set it now, opening Bank and voucher numbering', async () => {
    const sentence = '310-0020 has no voucher letter yet, so the voucher was not checked. Set its letter on Bank and voucher numbering, then check again.';
    checkAsync.mockImplementationOnce(async () => {
      throw Object.assign(new Error(sentence), { status: 409, body: JSON.stringify({ error: 'bank_letter_missing', message: sentence }) });
    });
    notifyMock.mockClear();
    shown.detail = { ...DETAIL, paymentVoucher: { ...DETAIL.paymentVoucher, submitted_at: '2026-09-08T01:00:00Z', submitted_by: 'Chew' } };
    try {
      draw('/scm/payment-vouchers/pv-9');
      fireEvent.click(await screen.findByRole('button', { name: 'Check' }));
      await waitFor(() => expect(notifyMock).toHaveBeenCalledTimes(1));
      expect(checkAsync).toHaveBeenCalledWith('pv-9');
      expect(notifyMock.mock.calls[0]![0]).toEqual({ title: 'Check failed', body: sentence, tone: 'error', link: { label: 'Set it now', to: '/scm/settlement-setup' } });
    } finally {
      shown.detail = DETAIL;
    }
  });
});
