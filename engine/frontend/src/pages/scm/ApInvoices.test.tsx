/* AP Invoices — the Finance list shows BOTH kinds (owner 2026-09-06: 我想要
   两个都看到, 现有的 purchase invoice remain): purchase invoices as a
   read-only mirror linking to their own page, AP invoices raised here.
   Round 2: the list filters by supplier and prints what it shows, the bill
   carries an overall description. Round 3: a bill opens in a pop-out over
   the list; every field can be edited (a posted bill re-posts); a bill can
   be copied; the form's lines are a table in the owner's order with Insert
   adding a line and landing on it, amounts reading 1,800.00; the form scans
   a bill and attaches its pages after save. The server half is
   backend/tests/apInvoices.test.ts + apInvoiceEdit.test.ts. */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { stashPvFiles } from '../../vendor/scm/lib/pv-file-handoff';

type MadeBill = { id: string; invoice_number: string; total_sen: number };
const createAsync = vi.fn(async (_b: unknown): Promise<{ ok: boolean; invoice: MadeBill; invoices?: MadeBill[] }> => ({ ok: true, invoice: { id: 'api-2', invoice_number: '2990-API-2609-002', total_sen: 42_000 } }));
const updateAsync = vi.fn(async (_v: unknown) => ({ ok: true, invoice: { id: 'api-1', invoice_number: '2990-API-2609-001', total_sen: 420_000 }, reposted: false }));
const postAsync = vi.fn(async (_id: unknown) => ({ ok: true, jeNo: '2990-JE-2609-030', status: 'posted' }));
const cancelAsync = vi.fn(async (_id: unknown) => ({ ok: true }));
const uploadAsync = vi.fn(async (_v: unknown) => ({ ok: true, file: { id: 'f9' } }));
const deleteAsync = vi.fn(async (_v: unknown) => ({ ok: true }));
const listingAsync = vi.fn(async (_rows: unknown, _filter: unknown) => undefined);
const extractAsync = vi.fn(async (_bills: unknown) => ({ bills: [{
  index: 0, ok: true,
  extraction: {
    vendorName: 'HOUZS VENTURE HOLDING SDN. BHD.', vendorRegNo: null, documentKind: 'invoice', invoiceNumber: 'HVH-0912',
    invoiceDate: '2026-09-01', dueDate: '2026-09-30', currency: 'MYR', totalSen: 400_000, sstSen: null,
    lines: [{ description: 'Rent Sept', amountSen: 400_000 }],
  },
  supplierMatch: { id: 'sup-h', code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD', confidence: 'contains' },
  memory: { payeeName: 'HOUZS VENTURE HOLDING SDN BHD', debitAccountCode: '900-A001', purpose: 'SUPPLIER_PAYMENT', timesSeen: 1 },
}] }));
/* The detail's status — flipped by tests: a DRAFT may lose a file and edits plainly, a POSTED bill keeps files and re-posts on edit. */
let detailStatus = 'DRAFT';

const ROWS = [
  { kind: 'API', id: 'api-1', invoiceNumber: '2990-API-2609-001', supplierId: 'sup-h', supplierCode: '405-H001', supplierName: 'HOUZS VENTURE HOLDING SDN BHD', supplierInvoiceRef: 'HVH-0912', description: 'Rent September', invoiceDate: '2026-09-01', dueDate: '2026-09-30', currency: 'MYR', totalSen: 420_000, paidSen: 0, outstandingSen: 420_000, status: 'DRAFT', projects: ['Astrum R-13-03 renovation'], units: ['SKYLINE A-39-01'] },
  { kind: 'PI', id: 'pi-1', invoiceNumber: '2990-PI-2607-005', supplierId: 'sup-t', supplierCode: '400-H004', supplierName: 'HOOKKA INDUSTRIES SDN. BHD.', supplierInvoiceRef: null, description: null, invoiceDate: '2026-06-27', dueDate: '2026-07-27', currency: 'MYR', totalSen: 300_000, paidSen: 100_000, outstandingSen: 200_000, status: 'PARTIALLY_PAID', inLedger: false, notInLedgerReason: 'no_journal' },
];

const FACETS = {
  date: [['2026-09-01', 1], ['2026-06-27', 1], ['2025-08-28', 1]],
  supplier: [['HOUZS VENTURE HOLDING SDN BHD', 1], ['HOOKKA INDUSTRIES SDN. BHD.', 1], ['HIN LIM FURNITURE MANUFACTURER SDN BHD', 1]],
  status: [['DRAFT', 1], ['PARTIALLY_PAID', 1], ['POSTED', 1]],
};
const facetsAsked = vi.fn((_f: unknown) => undefined);
const pagedAsked = vi.fn((_f: unknown) => undefined);

/* The sub-departments a line names (SOP 1.1; chew 4 Nov 2026): one built-in row per department. */
vi.mock('../../conts/subDepartmentQueries', () => ({
  useSubDepartments: () => ({ data: { subDepartments: [
    { id: 's-gen', department: 'rental', name: 'Rental (general)', fixedKey: 'rental_general', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-dc', department: 'supply', name: 'Renovation (Dream Crafter)', fixedKey: 'dreamcrafter', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-co', department: 'shared', name: 'Company', fixedKey: 'company', staffDepartmentId: null, active: true, sort: 10 },
  ] } }),
}));
vi.mock('../../components/doc-attachments/DocAttachments', () => ({ DocAttachments: () => null, LineFilesButton: () => null })); // has its own tests and API check
vi.mock('../../conts/projectLimitQueries', () => ({
  useProjectOptions: () => ({ data: { projects: [{ id: 7, code: 'P7', name: 'SKYLINE D-25-13', funding: 'customer' }] } }),
  /* A line's unit (chew, 15 Nov 2026: a bill made from a payment request keeps its units). */
  useUnitOptions: () => ({ data: { units: [{ id: 'u-1', building: 'SKYLINE', unitNumber: 'D-25-13' }] } }),
}));
vi.mock('../../vendor/scm/lib/ap-invoice-queries', () => ({
  useApInvoicesPaged: (filters: { supplierId?: string }) => {
    pagedAsked(filters);
    const rows = ROWS.filter((row) => !filters.supplierId || row.supplierId === filters.supplierId);
    return { data: { rows, total: rows.length, page: 0, pageSize: 50 }, isLoading: false, isFetching: false, isPlaceholderData: false, isError: false, error: null };
  },
  /* Every bill's date, supplier and status, as the server counts them — an opening bill from 28/08/2025 is not on the page. */
  useApInvoiceFacets: (filters: unknown) => { facetsAsked(filters); return { data: { facets: FACETS } }; },
  fetchAllApInvoices: async (filters: { supplierId?: string }) => ROWS.filter((row) => !filters.supplierId || row.supplierId === filters.supplierId),
  useApInvoiceDetail: (id: string | null) => ({ data: id ? {
    invoice: { id: 'api-1', invoice_number: '2990-API-2609-001', supplier_id: 'sup-h', supplier_invoice_ref: 'HVH-0912', invoice_date: '2026-09-01', due_date: null, currency: 'MYR', total_sen: 420_000, paid_sen: 0, status: detailStatus, notes: 'Rent September', posted_at: null, posted_by: null },
    lines: [{ id: 'l1', line_no: 1, description: 'Rent Sept', debit_account_code: '900-A001', amount_sen: 400_000, department: 'rental', project_id: 7, project_name: 'Skyline Reno', unit_id: 'u-1', unit_label: 'SKYLINE A-30-07' }, { id: 'l2', line_no: 2, description: null, debit_account_code: '900-A002', amount_sen: 20_000, department: 'shared' }],
    supplier: { id: 'sup-h', code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD' },
    projects: ['Skyline Reno'], units: ['SKYLINE A-30-07'],
  } : undefined, isLoading: false }),
  useCreateApInvoice: () => ({ mutateAsync: createAsync, isPending: false }),
  useUpdateApInvoice: () => ({ mutateAsync: updateAsync, isPending: false }),
  usePostApInvoice: () => ({ mutateAsync: postAsync, isPending: false }),
  useCancelApInvoice: () => ({ mutateAsync: cancelAsync, isPending: false }),
  useApInvoiceFiles: (id: string | null) => ({ data: id ? { files: [{ id: 'f1', file_name: 'rent.pdf', mime: 'application/pdf', size_bytes: 120_000, sort_no: 1, created_at: '2026-09-06T02:00:00Z' }] } : undefined, isLoading: false }),
  useUploadApInvoiceFile: () => ({ mutateAsync: uploadAsync, isPending: false }),
  useDeleteApInvoiceFile: () => ({ mutateAsync: deleteAsync, isPending: false }),
  useReorderApInvoiceFiles: () => ({ mutateAsync: vi.fn(), isPending: false }),
  fetchApInvoiceFileBlobUrl: vi.fn(),
}));
vi.mock('../../vendor/scm/lib/payment-voucher-queries', () => ({
  useExtractBills: () => ({ mutateAsync: extractAsync, isPending: false }),
  fileToBase64: async (f: File) => `b64:${f.name}`,
  PV_FILE_ACCEPT: 'image/jpeg,image/png,image/webp,application/pdf',
}));
/* A request's papers, fetched as the finance file route serves them (chew, 16 Nov 2026: the bill reader reads them). */
vi.mock('../../conts/claimsQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../conts/claimsQueries')>()),
  requestFileUrl: async (requestId: string, fileId: string) => `blob:${requestId}/${fileId}`,
}));
vi.mock('../../vendor/scm/lib/ap-invoice-listing-pdf', () => ({
  generateApListingPdf: (rows: unknown, filter: unknown) => listingAsync(rows, filter),
}));
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  /* The real pure helpers stay (postableAccounts — docs/bugs/0693); only the hooks are stubbed. */
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  isControlSpecial: (s: string | null | undefined) => s === 'SDC' || s === 'SCC' || s === 'SBS',
  useAccounts: () => ({ data: { accounts: [
    { account_code: '900-0000', account_name: 'Operating Expense', account_type: 'EXPENSE', parent_code: null, is_active: true, acc_money: false, special_type: null },
    { account_code: '900-A001', account_name: 'RENTAL', account_type: 'EXPENSE', parent_code: '900-0000', is_active: true, acc_money: false, special_type: null },
    { account_code: '900-A002', account_name: 'SERVICE FEE', account_type: 'EXPENSE', parent_code: '900-0000', is_active: true, acc_money: false, special_type: null },
    { account_code: '400-0000', account_name: 'ACCOUNT PAYABLE', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false, special_type: 'SCC' },
  ] }, isLoading: false }),
}));
vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  useSuppliers: () => ({ data: [{ id: 'sup-h', code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD' }, { id: 'sup-t', code: '400-H004', name: 'HOOKKA INDUSTRIES SDN. BHD.' }], isLoading: false }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));
const confirmFn = vi.fn(async (_a: unknown) => true);
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => confirmFn }));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));
/* Who entered it (owner, 28 Dec 2026); the drawer has its own tests (DocumentHistoryButton.test.tsx). */
const historyAsked = vi.fn((_type: string, _id: string | null) => undefined);
vi.mock('../../vendor/scm/lib/entity-audit-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/entity-audit-queries')>()),
  useEntityAuditLog: (type: string, id: string | null) => { historyAsked(type, id); return { data: [], isLoading: false, error: null }; },
}));

import { ApInvoices } from './ApInvoices';

const draw = () => render(<MemoryRouter><ApInvoices /></MemoryRouter>);
const dialog = () => screen.getByRole('dialog');
const setAmount = (label: string, rm: string) => {
  const box = screen.getByLabelText(label);
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: rm } });
  fireEvent.blur(box);
};

describe('both kinds on one list', () => {
  test('a purchase invoice mirrors with a link to its own page; the description shows', () => {
    draw();
    expect(screen.getByText('Purchase Invoice')).toBeTruthy();
    expect(screen.getByText('AP Invoice')).toBeTruthy();
    expect(screen.getByText('2990-PI-2607-005').closest('a')!.getAttribute('href')).toBe('/scm/purchase-invoices/pi-1');
    expect(screen.getByText('2990-PI-2607-005').closest('tr')!.textContent).toContain('2,000.00');
    expect(screen.getByText('Rent September')).toBeTruthy();
  });

  /* W5-28: "Posted, RM 700.00 outstanding" here while the Supplier ledger and Creditor aging said 0. */
  test('a bill with no journal says "Not in the ledger yet" beside its status; a bill without the flag does not', () => {
    draw();
    const unposted = screen.getByText('2990-PI-2607-005').closest('tr')!;
    expect(unposted.textContent).toContain('Not in the ledger yet');
    expect(within(unposted).getByText(/Not in the ledger yet/).getAttribute('title')).toContain('Supplier ledger and the Creditor aging do not count it');
    expect(screen.getByText('2990-API-2609-001').closest('tr')!.textContent).not.toContain('ledger');
  });

  test('Project / unit names what each bill is for: the project, then the unit; a purchase invoice shows a dash', () => {
    draw();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^Project \/ unit$/i)]));
    expect(screen.getByText('Astrum R-13-03 renovation, SKYLINE A-39-01')).toBeTruthy();
    expect(screen.getByText('2990-PI-2607-005').closest('tr')!.textContent).toContain('—');
  });

  test('an AP invoice opens in a pop-out OVER the list with its lines and description; Post confirms then calls the post', async () => {
    postAsync.mockClear(); confirmFn.mockClear();
    draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    const d = dialog();
    expect(within(d).getByText('Rent Sept')).toBeTruthy();
    expect(within(d).getByText('Rent September')).toBeTruthy();
    /* What the bill is for (finance, 15 Dec 2026): the header names the project and unit, and each line its own. */
    expect(within(d).getByText('Skyline Reno, SKYLINE A-30-07')).toBeTruthy();
    expect(within(d).getByText('Skyline Reno')).toBeTruthy();
    expect(within(d).getByText('SKYLINE A-30-07')).toBeTruthy();
    /* The list is still there behind it — nothing was pushed in above it. */
    expect(screen.getByText('2990-PI-2607-005')).toBeTruthy();
    fireEvent.click(within(d).getByText('Post'));
    await waitFor(() => expect(postAsync).toHaveBeenCalledWith('api-1'));
    expect(JSON.stringify(confirmFn.mock.calls[0]![0])).toMatch(/Post 2990-API-2609-001/);
    fireEvent.click(within(d).getByLabelText('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test("the pop-out's History is that bill's, and closing it leaves the bill open", () => {
    draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    expect(historyAsked).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByText('History'));
    expect(historyAsked).toHaveBeenCalledWith('AP_INVOICE', 'api-1');
    const history = screen.getByRole('dialog', { name: 'AP invoice history' });
    expect(within(history).getByText(/Who entered it was not recorded/)).toBeTruthy();
    fireEvent.click(within(history).getByRole('button'));
    expect(within(dialog()).getByText('Rent September')).toBeTruthy();
  });

  test('the supplier filter narrows the list, and Print listing prints exactly what is shown', async () => {
    listingAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('Print listing'));
    await waitFor(() => expect(listingAsync).toHaveBeenCalledTimes(1));
    expect((listingAsync.mock.calls[0]![0] as unknown[]).length).toBe(2);
    expect(listingAsync.mock.calls[0]![1]).toEqual({ kind: 'ALL', supplierName: null });
    fireEvent.focus(screen.getByLabelText('Filter by supplier'));
    fireEvent.mouseDown(screen.getByText('400-H004 · HOOKKA INDUSTRIES SDN. BHD.'));
    expect(screen.queryByText('2990-API-2609-001')).toBeNull();
    fireEvent.click(screen.getByText('Print listing'));
    await waitFor(() => expect(listingAsync).toHaveBeenCalledTimes(2));
    expect((listingAsync.mock.calls[1]![0] as unknown[]).length).toBe(1);
    expect(listingAsync.mock.calls[1]![1]).toEqual({ kind: 'ALL', supplierName: 'HOOKKA INDUSTRIES SDN. BHD.' });
  });
});

describe('raising an AP invoice', () => {
  test('supplier, a line on a LEAF account (headers and controls never offered), an amount that reads 420.00 → the create payload', async () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const d = dialog();
    fireEvent.focus(within(d).getByLabelText('AP invoice supplier'));
    fireEvent.mouseDown(screen.getByText('405-H001 · HOUZS VENTURE HOLDING SDN BHD'));
    fireEvent.change(within(d).getByLabelText('Supplier invoice ref'), { target: { value: 'HVH-1001' } });
    fireEvent.change(within(d).getByLabelText('AP invoice description'), { target: { value: 'Rent October' } });
    fireEvent.change(within(d).getByLabelText('line 1 description'), { target: { value: 'Rent Oct' } });
    const accountBox = within(d).getAllByRole('combobox').find((el) => (el as HTMLInputElement).placeholder?.includes('account this line'))!;
    fireEvent.focus(accountBox);
    expect(screen.queryByText(/Operating Expense/)).toBeNull();
    expect(screen.queryByText(/ACCOUNT PAYABLE/)).toBeNull();
    fireEvent.mouseDown(screen.getByText('900-A001 · RENTAL'));
    setAmount('line 1 amount', '420');
    expect((within(d).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('420.00');
    /* Conts: each line's department (finance phase 1, spec 3.5) — Save waits for it. */
    fireEvent.click(within(d).getByText('Save as draft'));
    expect(within(d).getByRole('alert').textContent).toBe('Line 1: choose a department.');
    expect(within(d).getByLabelText('line 1 department').getAttribute('aria-invalid')).toBe('true');
    expect(createAsync).not.toHaveBeenCalled();
    fireEvent.change(within(d).getByLabelText('line 1 department'), { target: { value: 's-gen' } });
    /* Conts: the project a cost belongs to (renovation completion %, plan 2026-10-31 Task 2) — blank means none. */
    fireEvent.click(within(d).getByRole('combobox', { name: 'line 1 project' }));
    fireEvent.click(screen.getByText('SKYLINE D-25-13'));
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync.mock.calls[0]![0]).toMatchObject({
      supplierId: 'sup-h', supplierInvoiceRef: 'HVH-1001', notes: 'Rent October',
      lines: [{ description: 'Rent Oct', debitAccountCode: '900-A001', amountSen: 42_000, department: 'rental', subDepartmentId: 's-gen', projectId: 7 }],
    });
  });

  test('a wrong line is named by its place on screen and its boxes are marked; a blank line is not', () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const d = dialog();
    fireEvent.focus(within(d).getByLabelText('AP invoice supplier'));
    fireEvent.mouseDown(screen.getByText('405-H001 · HOUZS VENTURE HOLDING SDN BHD'));
    fireEvent.keyDown(within(d).getByLabelText('line 1 amount'), { key: 'Insert' });
    fireEvent.change(within(d).getByLabelText('line 2 description'), { target: { value: 'Rent Oct' } });
    fireEvent.click(within(d).getByText('Save as draft'));
    expect([...within(d).getByRole('alert').children].map((problem) => problem.textContent))
      .toEqual(['Line 2: choose an account.', 'Line 2: enter an amount above 0.', 'Line 2: choose a department.']);
    expect(within(d).getByLabelText('line 2 amount').getAttribute('aria-invalid')).toBe('true');
    expect(within(d).getByLabelText('line 1 amount').getAttribute('aria-invalid')).toBeNull();
    expect(createAsync).not.toHaveBeenCalled();
  });

  test('the bill project fills every line, added ones too', async () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const d = dialog();
    fireEvent.focus(within(d).getByLabelText('AP invoice supplier'));
    fireEvent.mouseDown(screen.getByText('405-H001 · HOUZS VENTURE HOLDING SDN BHD'));
    const account = (n: number) => within(d).getAllByRole('combobox').filter((el) => (el as HTMLInputElement).placeholder?.includes('account this line'))[n - 1]!;
    fireEvent.focus(account(1));
    fireEvent.mouseDown(screen.getByText('900-A002 · SERVICE FEE'));
    setAmount('line 1 amount', '100');
    fireEvent.change(within(d).getByLabelText('line 1 department'), { target: { value: 's-dc' } });
    fireEvent.click(within(d).getByRole('combobox', { name: 'Bill project' }));
    fireEvent.click(screen.getByText('SKYLINE D-25-13'));
    fireEvent.keyDown(within(d).getByLabelText('line 1 amount'), { key: 'Insert' });
    fireEvent.focus(account(2));
    fireEvent.mouseDown(screen.getByText('900-A001 · RENTAL'));
    setAmount('line 2 amount', '50');
    fireEvent.change(within(d).getByLabelText('line 2 department'), { target: { value: 's-dc' } });
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync.mock.calls[0]![0]).toMatchObject({ lines: [
      { debitAccountCode: '900-A002', amountSen: 10_000, projectId: 7 },
      { debitAccountCode: '900-A001', amountSen: 5_000, projectId: 7 },
    ] });
  });

  test("the lines are a table in the owner's order; Insert adds a line and lands on its account; Enter on an amount moves down; a line can be removed", () => {
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const d = dialog();
    const amountHead = within(d).getByText('Amount (RM)');
    expect([...amountHead.parentElement!.children].map((c) => c.textContent)).toEqual(['Account', 'Description', 'Amount (RM)', 'Department', 'Project', 'Unit', '']);

    fireEvent.keyDown(within(d).getByLabelText('line 1 amount'), { key: 'Insert' });
    expect(within(d).getByLabelText('line 2 amount')).toBeTruthy();
    const landed = document.activeElement as HTMLElement | null;
    expect(landed?.getAttribute('role')).toBe('combobox');
    expect(landed?.closest('tr')?.getAttribute('data-line')).toBe('2');

    fireEvent.keyDown(within(d).getByLabelText('line 2 amount'), { key: 'Enter' });
    expect(within(d).getByLabelText('line 3 amount')).toBeTruthy();
    expect((document.activeElement as HTMLElement | null)?.closest('tr')?.getAttribute('data-line')).toBe('3');

    fireEvent.click(within(d).getByLabelText('remove line 3'));
    expect(within(d).queryByLabelText('line 3 amount')).toBeNull();
  });
});

describe('the scanned bill (OCR) and its files', () => {
  test("Scan bill pre-fills the supplier, the bill's number, dates and lines with the remembered account; the pages attach after save", async () => {
    createAsync.mockClear(); uploadAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const d = dialog();
    const page = new File(['%PDF'], 'rent.pdf', { type: 'application/pdf' });
    fireEvent.change(within(d).getByLabelText('Scan bill files'), { target: { files: [page] } });
    await waitFor(() => expect(within(d).getByText(/Read — check every figure/)).toBeTruthy());
    expect(extractAsync).toHaveBeenCalledWith([{ files: [{ name: 'rent.pdf', mime: 'application/pdf', dataBase64: 'b64:rent.pdf' }] }]);
    expect((within(d).getByLabelText('Supplier invoice ref') as HTMLInputElement).value).toBe('HVH-0912');
    /* The amount re-dresses from the new line value in a passive effect — a tick after the note. */
    await waitFor(() => expect((within(d).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('4,000.00'));
    expect(within(d).getByText(/Account 900-A001 filled/)).toBeTruthy();
    expect(within(d).getByText(/1 scanned file\(s\) will be attached/)).toBeTruthy();

    fireEvent.change(within(d).getByLabelText('line 1 department'), { target: { value: 's-co' } });
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync.mock.calls[0]![0]).toMatchObject({
      supplierId: 'sup-h', supplierInvoiceRef: 'HVH-0912', invoiceDate: '2026-09-01', dueDate: '2026-09-30',
      /* What the reader fills is upper case (owner 2026-09-08: 帮我 fill data 时默认全部大写). */
      lines: [{ description: 'RENT SEPT', debitAccountCode: '900-A001', amountSen: 400_000, department: 'shared', subDepartmentId: 's-co' }],
    });
    await waitFor(() => expect(uploadAsync).toHaveBeenCalledWith({ invoiceId: 'api-2', file: { name: 'rent.pdf', mime: 'application/pdf', dataBase64: 'b64:rent.pdf' } }));
  });

  /* 拖进来 upload (owner 2026-09-08): a bill dropped on the scan row reads like a picked one. */
  test('a bill dropped onto the New form is read like a picked one', async () => {
    extractAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('New AP invoice'));
    const zone = within(dialog()).getByLabelText('Drop the bill here');
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['%PDF'], 'drop.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(extractAsync).toHaveBeenCalledWith([{ files: [{ name: 'drop.pdf', mime: 'application/pdf', dataBase64: 'b64:drop.pdf' }] }]));
  });
});

/* The pile for AP invoices (owner 2026-09-08: 我可能同时 upload 多张 supplier 给的
   invoice, 所以要分出来一张一张): "Scan bills" beside New opens the pile page,
   and a bill handed back opens the New form pre-filled, upper case, its pages
   waiting to attach. */
describe('the bill pile hands one bill over as one AP invoice', () => {
  test('Scan bills sits beside New AP invoice and opens the pile page', () => {
    const view = render(
      <MemoryRouter initialEntries={['/scm/ap-invoices']}>
        <Routes>
          <Route path="/scm/ap-invoices" element={<ApInvoices />} />
          <Route path="/scm/ap-invoices/scan" element={<div>PILE PAGE</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('Scan bills'));
    expect(screen.getByText('PILE PAGE')).toBeTruthy();
    view.unmount();
  });

  test('a bill handed over from the pile opens the New form pre-filled, in upper case, with its pages waiting to attach', async () => {
    createAsync.mockClear(); uploadAsync.mockClear();
    stashPvFiles([{ name: 'rent.pdf', mime: 'application/pdf', dataBase64: 'b64:rent.pdf' }]);
    render(
      <MemoryRouter initialEntries={[{ pathname: '/scm/ap-invoices', state: { apPrefill: {
        extraction: {
          vendorName: 'HOUZS VENTURE HOLDING SDN. BHD.', vendorRegNo: null, documentKind: 'invoice', invoiceNumber: 'hvh-0913',
          invoiceDate: '2026-09-02', dueDate: null, currency: 'MYR', totalSen: 150_000, sstSen: null,
          lines: [{ description: 'Rent Oct', amountSen: 150_000 }],
        },
        supplierMatch: { id: 'sup-h', code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD', confidence: 'contains' },
        memory: { payeeName: 'HOUZS VENTURE HOLDING SDN BHD', debitAccountCode: '900-A001', purpose: 'SUPPLIER_PAYMENT', timesSeen: 2 },
      } } }]}><ApInvoices /></MemoryRouter>,
    );
    const d = dialog();
    expect(within(d).getByText(/Read — check every figure/)).toBeTruthy();
    expect((within(d).getByLabelText('Supplier invoice ref') as HTMLInputElement).value).toBe('HVH-0913');
    expect((within(d).getByLabelText('line 1 description') as HTMLInputElement).value).toBe('RENT OCT');
    expect(within(d).getByText(/1 scanned file\(s\) will be attached/)).toBeTruthy();
    fireEvent.change(within(d).getByLabelText('line 1 department'), { target: { value: 's-gen' } });
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync.mock.calls[0]![0]).toMatchObject({
      supplierId: 'sup-h', supplierInvoiceRef: 'HVH-0913', invoiceDate: '2026-09-02',
      lines: [{ description: 'RENT OCT', debitAccountCode: '900-A001', amountSen: 150_000, department: 'rental', subDepartmentId: 's-gen' }],
    });
    await waitFor(() => expect(uploadAsync).toHaveBeenCalledWith({ invoiceId: 'api-2', file: { name: 'rent.pdf', mime: 'application/pdf', dataBase64: 'b64:rent.pdf' } }));
  });

  /* Conts (chew, 16 Nov 2026): Make AP invoice on payment requests opens this form filled in, one request after another;
     finance chooses the supplier of a payee typed in and each line's account here, and the save names the request. */
  test('payment requests open the New form one after another; the supplier and accounts are chosen here', async () => {
    createAsync.mockClear();
    const req = (id: string, no: string, supplierId: string | null) => ({ id, requestNo: no, type: 'PAYMENT', supplierId, payeeName: 'Houzs Venture', wantedOn: '2026-11-30', note: null,
      lines: [{ id: `${id}-L1`, description: 'Rent Nov', amountSen: 150_000, department: 'rental', projectId: null, unitId: 'u-1', subDepartmentId: 's-gen' }] });
    render(<MemoryRouter initialEntries={[{ pathname: '/scm/ap-invoices', state: { fromRequests: [req('Q1', 'PRQ-2611-001', null), req('Q2', 'PRQ-2611-002', 'sup-h')] } }]}><ApInvoices /></MemoryRouter>);
    let d = dialog();
    expect(within(d).getByText(/from PRQ-2611-001 \(1 of 2\)/)).toBeTruthy();
    expect(within(d).getByText(/choose the supplier/)).toBeTruthy();
    expect((within(d).getByLabelText('line 1 description') as HTMLInputElement).value).toBe('Rent Nov');
    fireEvent.focus(within(d).getByLabelText('AP invoice supplier'));
    fireEvent.mouseDown(screen.getByText('405-H001 · HOUZS VENTURE HOLDING SDN BHD'));
    const pick = () => {
      const box = within(d).getAllByRole('combobox').find((el) => (el as HTMLInputElement).placeholder?.includes('account this line'))!;
      fireEvent.focus(box);
      fireEvent.mouseDown(screen.getByText('900-A001 · RENTAL'));
    };
    pick();
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(1));
    expect(createAsync.mock.calls[0]![0]).toMatchObject({
      paymentRequestId: 'Q1', supplierId: 'sup-h', dueDate: '2026-11-30', provisional: false,
      lines: [{ description: 'Rent Nov', debitAccountCode: '900-A001', amountSen: 150_000, unitId: 'u-1', sourceRequestLineId: 'Q1-L1' }],
    });
    d = dialog();
    expect(within(d).getByText(/from PRQ-2611-002 \(2 of 2\)/)).toBeTruthy();
    pick();
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(2));
    expect(createAsync.mock.calls[1]![0]).toMatchObject({ paymentRequestId: 'Q2', supplierId: 'sup-h' });
  });

  test("a request's papers are read as the form opens: number, date and descriptions from the bill (chew, 16 Nov 2026)", async () => {
    extractAsync.mockClear();
    vi.stubGlobal('fetch', async () => new Response(new Blob(['%PDF'])));
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = () => {};
    const req = { id: 'Q3', requestNo: 'PRQ-2611-003', type: 'PAYMENT', supplierId: 'sup-h', payeeName: 'Houzs Venture', wantedOn: null, note: null,
      lines: [{ id: 'Q3-L1', description: 'rent', amountSen: 400_000, department: 'rental', projectId: null, unitId: null }],
      files: [{ id: 'F1', fileName: 'invoice.pdf', mime: 'application/pdf' }] };
    render(<MemoryRouter initialEntries={[{ pathname: '/scm/ap-invoices', state: { fromRequests: [req] } }]}><ApInvoices /></MemoryRouter>);
    await waitFor(() => expect(extractAsync).toHaveBeenCalledWith([{ files: [{ name: 'invoice.pdf', mime: 'application/pdf', dataBase64: 'b64:invoice.pdf' }] }]));
    const d = await waitFor(() => dialog());
    await waitFor(() => expect((within(d).getByLabelText('Supplier invoice ref') as HTMLInputElement).value).toBe('HVH-0912'));
    expect((within(d).getByLabelText('line 1 description') as HTMLInputElement).value).toBe('RENT SEPT');
    expect(within(d).getByText(/Read from the request's papers/)).toBeTruthy();
    vi.unstubAllGlobals();
    URL.revokeObjectURL = revoke;
  });

  /* Finance, 24 Dec 2026: two invoices sent under one request are booked as two bills. */
  const splitReq = { id: 'Q5', requestNo: 'PRQ-2612-005', type: 'PAYMENT', supplierId: 'sup-h', payeeName: 'Houzs Venture', wantedOn: null, note: null,
    lines: [{ id: 'Q5-L1', description: 'Inspection', amountSen: 97_000, department: 'rental', projectId: null, unitId: null, subDepartmentId: 's-gen' }], files: [] as unknown[] };
  const openWith = (r: unknown) => render(<MemoryRouter initialEntries={[{ pathname: '/scm/ap-invoices', state: { fromRequests: [r] } }]}><ApInvoices /></MemoryRouter>);
  const pickIn = (el: HTMLElement) => {
    const box = within(el).getAllByRole('combobox').find((x) => (x as HTMLInputElement).placeholder.includes('account this line'))!;
    fireEvent.focus(box);
    fireEvent.mouseDown(screen.getByText('900-A001 · RENTAL'));
  };
  const type = (el: HTMLElement, label: string, value: string) => {
    const box = within(el).getByLabelText(label);
    fireEvent.focus(box); fireEvent.change(box, { target: { value } }); fireEvent.blur(box);
  };
  test('Split into 2: the second takes what the first leaves, both are saved at once; One AP invoice is as before', async () => {
    createAsync.mockClear();
    createAsync.mockResolvedValueOnce({ ok: true, invoice: { id: 'api-1', invoice_number: 'API-1', total_sen: 50_000 }, invoices: [{ id: 'api-1', invoice_number: 'API-1', total_sen: 50_000 }, { id: 'api-2', invoice_number: 'API-2', total_sen: 47_000 }] });
    openWith(splitReq);
    const d = dialog();
    expect(within(d).getByText('Save as draft')).toBeTruthy();
    fireEvent.click(within(d).getByText('Split into 2'));
    const first = await waitFor(() => within(d).getByRole('region', { name: 'Invoice 1' }));
    const second = within(d).getByRole('region', { name: 'Invoice 2' });
    expect(within(d).queryByText('Save as draft')).toBeNull();
    type(first, 'line 1 amount', '500');
    await waitFor(() => expect((within(second).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('470.00'));
    expect(within(d).getByText('Same as the request')).toBeTruthy();
    pickIn(first); pickIn(second);
    type(first, 'Supplier invoice ref', 'A-1');
    type(second, 'Supplier invoice ref', 'A-1');
    expect(within(d).getByText(/same supplier.s invoice number/)).toBeTruthy();
    expect((within(d).getByText('Save 2 AP invoices').closest('button') as HTMLButtonElement).disabled).toBe(true);
    type(second, 'Supplier invoice ref', 'A-2');
    /* Typed by hand, the second no longer follows the first. */
    type(second, 'line 1 amount', '400');
    type(first, 'line 1 amount', '600');
    expect((within(second).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('400.00');
    expect(within(d).getByText(/The request will change to/)).toBeTruthy();
    fireEvent.click(within(d).getByText('Save 2 AP invoices'));
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(1));
    expect(createAsync.mock.calls[0]![0]).toMatchObject({ paymentRequestId: 'Q5', supplierId: 'sup-h', splitBills: [
      { supplierInvoiceRef: 'A-1', fileIds: [], lines: [{ amountSen: 60_000, debitAccountCode: '900-A001', sourceRequestLineId: 'Q5-L1' }] },
      { supplierInvoiceRef: 'A-2', fileIds: [], lines: [{ amountSen: 40_000, debitAccountCode: '900-A001' }] },
    ] });
  });
  test('a paper each, and a line each, to start from; back to one; a deposit is not split', async () => {
    const files = [{ id: 'F1', fileName: 'a.heic', mime: 'image/heic' }, { id: 'F2', fileName: 'b.heic', mime: 'image/heic' }];
    const view = openWith({ ...splitReq, files, lines: [splitReq.lines[0], { ...splitReq.lines[0], id: 'Q5-L2', amountSen: 10_000 }] });
    const d = await waitFor(() => dialog());
    fireEvent.click(within(d).getByText('Split into 2'));
    const first = await waitFor(() => within(d).getByRole('region', { name: 'Invoice 1' }));
    const second = within(d).getByRole('region', { name: 'Invoice 2' });
    const ticks = (el: HTMLElement) => within(el).getAllByRole('checkbox').map((x) => (x as HTMLInputElement).checked);
    expect([ticks(first), ticks(second)]).toEqual([[true, false], [false, true]]);
    expect([first, second].map((el) => (within(el).getByLabelText('line 1 amount') as HTMLInputElement).value)).toEqual(['970.00', '100.00']);
    fireEvent.click(within(second).getAllByRole('checkbox')[1]!);
    expect(within(d).getByText('Photo 2 is on neither invoice.')).toBeTruthy();
    fireEvent.click(within(d).getByText('One AP invoice'));
    expect(within(d).getByText('Save as draft')).toBeTruthy();
    view.unmount();
    openWith({ ...splitReq, type: 'DEPOSIT' });
    expect(within(dialog()).queryByText('Split into 2')).toBeNull();
  });
  test('the other half made again after one was cancelled: the supplier fixed, the rest filled in', async () => {
    createAsync.mockClear();
    openWith({ ...splitReq, second: { invoiceNumber: 'API-1', totalSen: 50_000, askedSen: 97_000 }, lines: [{ ...splitReq.lines[0], id: undefined, amountSen: 47_000 }] });
    const d = dialog();
    expect(within(d).getByText(/the other half of PRQ-2612-005, beside API-1/)).toBeTruthy();
    expect(within(d).getByText('Same as the request')).toBeTruthy();
    pickIn(d);
    fireEvent.click(within(d).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(1));
    expect(createAsync.mock.calls[0]![0]).toMatchObject({ paymentRequestId: 'Q5', supplierId: 'sup-h', secondBill: true, lines: [{ amountSen: 47_000 }] });
  });

  test('the Files card in the pop-out: a draft bill may lose a file; a posted bill keeps its files but still takes one', () => {
    detailStatus = 'DRAFT';
    const first = draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    expect(screen.getByText('rent.pdf')).toBeTruthy();
    expect(screen.getByLabelText('Remove rent.pdf')).toBeTruthy();
    expect(screen.getByLabelText('Attach bill files')).toBeTruthy();
    first.unmount();

    detailStatus = 'POSTED';
    draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    expect(screen.getByText('rent.pdf')).toBeTruthy();
    expect(screen.queryByLabelText('Remove rent.pdf')).toBeNull();
    expect(screen.getByLabelText('Attach bill files')).toBeTruthy();
    expect(screen.getByText(/locked with the posted bill/)).toBeTruthy();
    detailStatus = 'DRAFT';
  });
});

describe('editing and copying a bill (round 3)', () => {
  test('Edit opens the form filled from the bill and saving sends the PATCH; a posted bill says it will re-post', async () => {
    updateAsync.mockClear();
    detailStatus = 'DRAFT';
    const first = draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    fireEvent.click(screen.getByText('Edit'));
    const form = screen.getAllByRole('dialog')[1]!;
    expect((within(form).getByLabelText('Supplier invoice ref') as HTMLInputElement).value).toBe('HVH-0912');
    expect((within(form).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('4,000.00');
    fireEvent.change(within(form).getByLabelText('AP invoice description'), { target: { value: 'Rent Sept revised' } });
    fireEvent.click(within(form).getByText('Save changes'));
    await waitFor(() => expect(updateAsync).toHaveBeenCalled());
    expect(updateAsync.mock.calls[0]![0]).toMatchObject({
      id: 'api-1',
      body: { supplierId: 'sup-h', supplierInvoiceRef: 'HVH-0912', invoiceDate: '2026-09-01', notes: 'Rent Sept revised',
        lines: [{ description: 'Rent Sept', debitAccountCode: '900-A001', amountSen: 400_000, department: 'rental' }, { debitAccountCode: '900-A002', amountSen: 20_000, department: 'shared' }] },
    });
    first.unmount();

    detailStatus = 'POSTED';
    draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    fireEvent.click(screen.getByText('Edit'));
    const posted = screen.getAllByRole('dialog')[1]!;
    expect(within(posted).getByText(/saving re-posts it/)).toBeTruthy();
    expect(within(posted).getByText('Save & re-post')).toBeTruthy();
    detailStatus = 'DRAFT';
  });

  test("Copy opens the form with the bill's supplier, description and lines, no supplier number and today's date; saving raises a new bill", async () => {
    createAsync.mockClear();
    draw();
    fireEvent.click(screen.getByText('2990-API-2609-001'));
    fireEvent.click(screen.getByText('Copy'));
    const form = screen.getAllByRole('dialog')[1]!;
    expect((within(form).getByLabelText('Supplier invoice ref') as HTMLInputElement).value).toBe('');
    expect((within(form).getByLabelText('AP invoice description') as HTMLInputElement).value).toBe('Rent September');
    expect((within(form).getByLabelText('line 1 amount') as HTMLInputElement).value).toBe('4,000.00');
    expect((within(form).getByLabelText('line 2 amount') as HTMLInputElement).value).toBe('200.00');
    fireEvent.click(within(form).getByText('Save as draft'));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    const body = createAsync.mock.calls[0]![0] as { supplierId: string; supplierInvoiceRef?: string; notes?: string; lines: unknown[] };
    expect(body.supplierId).toBe('sup-h');
    expect(body.supplierInvoiceRef).toBeUndefined();
    expect(body.notes).toBe('Rent September');
    expect(body.lines).toHaveLength(2);
  });
});

/* Finance, 15 Dec 2026: the filter only reached the 50 bills on screen, so nothing before 30/11 could be picked. */
describe('the column filters reach every bill, not the page', () => {
  test('the Supplier filter lists a supplier whose bills are on another page, and asks the server for its bills', async () => {
    pagedAsked.mockClear();
    draw();
    fireEvent.click(screen.getByLabelText('Filter & sort Supplier'));
    const option = await screen.findByText('HIN LIM FURNITURE MANUFACTURER SDN BHD');
    fireEvent.click(option);
    await waitFor(() => expect(pagedAsked).toHaveBeenLastCalledWith(expect.objectContaining({ supplierNames: ['HIN LIM FURNITURE MANUFACTURER SDN BHD'] })));
  });

  test('the Date filter offers a date off the page', async () => {
    draw();
    fireEvent.click(screen.getByLabelText('Filter & sort Date'));
    expect(await screen.findByText(/2025/)).toBeTruthy();
  });
});
