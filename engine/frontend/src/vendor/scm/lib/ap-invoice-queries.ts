// ----------------------------------------------------------------------------
// ap-invoice-queries — the AP Invoice (the non-stock supplier bill) and the
// Finance list that shows it BESIDE the operational purchase invoices (owner
// 2026-09-06: 我想要两个都看到, 现有的 purchase invoice remain). Server half:
// backend/src/scm/routes/ap-invoices.ts.
// ----------------------------------------------------------------------------

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { fetchDocFileBlobUrl, type PvFile, type PvFilePayload } from './payment-voucher-queries';

export type ApListKind = 'ALL' | 'API' | 'PI';

/** One row of the Finance list — a purchase invoice (read-only mirror) or an
    AP invoice raised here; `kind` says which. */
export type ApListRow = {
  kind: 'API' | 'PI';
  id: string;
  invoiceNumber: string;
  supplierId: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  supplierInvoiceRef: string | null;
  /** The overall description (the notes column) — shown on the list and printed on the listing. */
  description: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  currency: string;
  totalSen: number;
  paidSen: number;
  outstandingSen: number;
  status: string;
  /** Conts: false when the bill is posted as a document but no journal carries it, so the Supplier ledger and the
      Creditor ageing do not count it; null where the question does not apply (a draft, a cancelled bill). */
  inLedger?: boolean | null;
  notInLedgerReason?: 'no_journal' | 'migrated' | null;
  /** Conts (chew, 15 Nov 2026): a quotation booked before its formal invoice (SOP 3.8). */
  provisional?: boolean;
  /** Conts (finance, 10 Dec 2026): the projects and units its lines are on, by name (none on a purchase invoice). */
  projects?: string[];
  units?: string[];
  /** Conts: set on what owners are owed for a month, which is paid on the Unit report only. */
  ownerMonth?: string | null;
};

export type ApInvoiceHeader = {
  id: string; invoice_number: string; supplier_id: string; supplier_invoice_ref: string | null;
  invoice_date: string; due_date: string | null; currency: string; total_sen: number; paid_sen: number;
  status: string; notes: string | null; posted_at: string | null; posted_by: string | null;
  created_at?: string | null; cancelled_at?: string | null; cancelled_by?: string | null;
  /** Conts (chew, 15 Nov 2026): the payment request it was made from, and a quotation not yet replaced by its formal invoice. */
  payment_request_id?: string | null; provisional?: boolean;
  /** Conts: the month whose Make final this bill to owners is kept in line with; changed and paid on the Unit report. */
  owner_month?: string | null;
};
export type ApInvoiceLine = {
  id: string; line_no: number; description: string | null; debit_account_code: string; amount_sen: number;
  /** Conts: the unit, and the payment request line it came from (kept through every edit). */
  unit_id?: string | null; source_request_line_id?: string | null;
  /** Conts (finance, 15 Dec 2026): the line's project and unit by name, as the bill's page shows them. */
  project_id?: number | null; project_name?: string | null; unit_label?: string | null;
};
/** Conts: the payment requests paid through a bill — the one it was made from, a deposit's balance. */
export type ApInvoiceRequest = { id: string; requestNo: string; type: 'PAYMENT' | 'DEPOSIT'; status: string; amountSen: number; balance: boolean };

export const useApInvoices = (kind: ApListKind = 'ALL') => useQuery({
  queryKey: ['ap-invoices', kind],
  queryFn: () => authedFetch<{ rows: ApListRow[] }>(`/ap-invoices?kind=${kind}`),
  staleTime: 15_000,
});

/* dates / supplierNames: the Date and Supplier funnels' ticks, applied by the server over every bill (finance,
   15 Dec 2026: the filter only reached the page on screen, so nothing before 30/11). */
export type ApListFilters = { kind: ApListKind; supplierId?: string; statuses?: string[]; from?: string; to?: string; q?: string; dates?: string[]; supplierNames?: string[] };
export type ApListPage = { rows: ApListRow[]; total: number; page: number; pageSize: number };

const apFilterParams = (filters: ApListFilters): URLSearchParams => {
  const usp = new URLSearchParams({ kind: filters.kind });
  if (filters.supplierId) usp.set('supplierId', filters.supplierId);
  if (filters.statuses?.length) usp.set('status', filters.statuses.join(','));
  if (filters.from) usp.set('from', filters.from);
  if (filters.to) usp.set('to', filters.to);
  if (filters.q?.trim()) usp.set('q', filters.q.trim());
  if (filters.dates?.length) usp.set('dates', filters.dates.join(','));
  /* A supplier's name may carry a comma: one parameter each. */
  for (const name of filters.supplierNames ?? []) usp.append('supplierName', name);
  return usp;
};

const apListParams = (filters: ApListFilters, page: number, pageSize: number): string => {
  const usp = apFilterParams(filters);
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return usp.toString();
};

/** The Date, Supplier and Status funnels' options with their counts, over every bill the filters match (GET /facets). */
export type ApListFacets = Record<'date' | 'supplier' | 'status', Array<[string, number]>>;
export const useApInvoiceFacets = (filters: ApListFilters) => {
  const usp = apFilterParams(filters).toString();
  return useQuery({
    queryKey: ['ap-invoices', 'facets', usp],
    queryFn: ({ signal }) => authedFetch<{ facets: ApListFacets }>(`/ap-invoices/facets?${usp}`, { signal }),
    placeholderData: (previous) => previous,
    staleTime: 15_000,
    retry: retryUnlessClientError,
  });
};

export const useApInvoicesPaged = (filters: ApListFilters, page: number, pageSize: number) => useQuery({
  queryKey: ['ap-invoices', 'paged', filters, page, pageSize],
  queryFn: ({ signal }) => authedFetch<ApListPage>(`/ap-invoices?${apListParams(filters, page, pageSize)}`, { signal }),
  placeholderData: (previous) => previous,
  staleTime: 15_000,
});

const EXPORT_PAGE_SIZE = 100;

export const fetchAllApInvoices = async (filters: ApListFilters): Promise<ApListRow[]> => {
  const all: ApListRow[] = [];
  for (let page = 0; ; page += 1) {
    const read = await authedFetch<ApListPage>(`/ap-invoices?${apListParams(filters, page, EXPORT_PAGE_SIZE)}`);
    all.push(...read.rows);
    if (read.rows.length === 0 || all.length >= read.total) return all;
  }
};

/** A supplier bill number booked on more than one live invoice of the same
    supplier (server: routes/ap-duplicate-bills.ts, ported from Houzs).
    Read-only; Finance cancels the wrong copy on its own page. `quotation`: the
    copies are quotations booked before the formal invoice (Conts) — a quotation
    never pairs with a formal invoice. */
export type DuplicateBillSettlement = { kind: 'PV' | 'CN'; id: string; number: string; status: string; amountSen: number };
export type DuplicateBillCopy = {
  id: string; invoiceNumber: string; supplierInvoiceRef: string | null; invoiceDate: string | null;
  currency: string; totalSen: number; paidSen: number; status: string; settlements: DuplicateBillSettlement[];
};
export type DuplicateBillGroup = {
  kind: 'API' | 'PI'; quotation: boolean; supplierId: string; supplierCode: string | null; supplierName: string | null;
  billKey: string; paidMoreThanOnce: boolean; copies: DuplicateBillCopy[];
};

export const useDuplicateSupplierBills = () => useQuery({
  queryKey: ['ap-invoices', 'duplicate-bills'],
  queryFn: () => authedFetch<{ groups: DuplicateBillGroup[] }>('/ap-invoices/duplicate-bills'),
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

/** A payment voucher that pays this bill (server: vouchersPaying); `amountSen` is what it put on this bill. */
export type ApInvoicePayment = { id: string; pvNumber: string; voucherDate: string | null; status: string; amountSen: number; voucherTotalSen: number };

export const useApInvoiceDetail = (id: string | null) => useQuery({
  queryKey: ['ap-invoice', id],
  queryFn: () => authedFetch<{ invoice: ApInvoiceHeader; lines: ApInvoiceLine[]; supplier: { id: string; code: string; name: string } | null; requests?: ApInvoiceRequest[]; projects?: string[]; units?: string[]; payments?: ApInvoicePayment[] }>(`/ap-invoices/${id}`),
  enabled: !!id,
});

const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['ap-invoices'] });
  void qc.invalidateQueries({ queryKey: ['ap-invoice'] });
  void qc.invalidateQueries({ queryKey: ['ap-aging'] });
};

export type ApInvoiceLineInput = { description?: string; debitAccountCode: string; amountSen: number; unitId?: string | null; sourceRequestLineId?: string | null };

/** One bill of a split request: its own number, dates, lines, and which of the request's papers it takes. */
export type SplitBillBody = { supplierInvoiceRef?: string; invoiceDate: string; dueDate?: string | null; notes?: string; lines: ApInvoiceLineInput[]; fileIds: string[] };

export const useCreateApInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { supplierId: string; supplierInvoiceRef?: string; invoiceDate: string; dueDate?: string | null; notes?: string; provisional?: boolean; lines: ApInvoiceLineInput[];
      /** Conts: the payment request this bill is made from (it takes the bill on save). */
      paymentRequestId?: string; idempotencyKey?: string }
      /* The request booked as two bills (finance, 24 Dec 2026), or the second of them made again after one was cancelled. */
      | { supplierId: string; paymentRequestId: string; splitBills: SplitBillBody[]; idempotencyKey?: string }
      | (SplitBillBody & { supplierId: string; paymentRequestId: string; secondBill: true; idempotencyKey?: string })) =>
      authedFetch<{ ok: boolean; invoice: ApInvoiceHeader; invoices?: ApInvoiceHeader[] }>(`/ap-invoices`, idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => { invalidate(qc); void qc.invalidateQueries({ queryKey: ['payment-requests'] }); },
  });
};

/** Edit — every field (owner 2026-09-06); a posted bill re-posts server-side
    (contra + fresh entry), which the reply says with `reposted`. */
export const useUpdateApInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    /* `replaced` (Conts): its quotation was replaced by the formal invoice, whose papers then take the quotation's place;
       the bill is saved by then, so trouble there only leaves its papers as they were. */
    mutationFn: async ({ id, body, replaced }: { id: string; replaced?: boolean; body: Partial<{ supplierId: string; supplierInvoiceRef: string | null; invoiceDate: string; dueDate: string | null; notes: string | null; provisional: boolean; lines: ApInvoiceLineInput[] }> }) => {
      const saved = await authedFetch<{ ok: boolean; invoice: ApInvoiceHeader; reposted?: boolean; jeNo?: string }>(`/ap-invoices/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      if (replaced) await authedFetch(`/ap-invoices/${id}/formal-invoice-papers`, { method: 'POST', body: '{}' }).catch(() => undefined);
      return saved;
    },
    /* Conts: a quotation replaced here takes its request off the Formal invoices tab, and its papers change. */
    onSuccess: () => { invalidate(qc); for (const k of ['ap-invoice-files', 'formal-invoices', 'payment-requests']) void qc.invalidateQueries({ queryKey: [k] }); },
  });
};

export const usePostApInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ok: boolean; jeNo: string; status: string }>(`/ap-invoices/${id}/post`, { method: 'POST', body: '{}' }),
    onSuccess: () => invalidate(qc),
  });
};

export const useCancelApInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ok: boolean }>(`/ap-invoices/${id}/cancel`, { method: 'POST', body: '{}' }),
    onSuccess: () => invalidate(qc),
  });
};

/* ── The bill's files (2026-09-06, owner: 附件也一起做) — the supplier's bill
   LIVES with the AP invoice as the scanned bill lives with its voucher: same
   row shape (scm.acc_ap_invoice_files), same R2 bucket, same reader; only the
   path differs. The AP Payment's print bundle appends these after the
   voucher's own files. Server: backend/src/scm/routes/ap-invoice-files.ts. */
const apInvoiceFilesQuery = (invoiceId: string | null) => ({
  queryKey: ['ap-invoice-files', invoiceId],
  queryFn: () => authedFetch<{ files: PvFile[] }>(`/ap-invoices/${invoiceId}/files`),
  enabled: !!invoiceId,
  retry: retryUnlessClientError,
});
export const useApInvoiceFiles = (invoiceId: string | null) => useQuery(apInvoiceFilesQuery(invoiceId));
/** The files of several AP invoices at once, in the order asked: a voucher shows those of every bill it pays. */
export const useFilesOfApInvoices = (invoiceIds: string[]) => useQueries({ queries: invoiceIds.map(apInvoiceFilesQuery) });

export const useUploadApInvoiceFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ invoiceId, file }: { invoiceId: string; file: PvFilePayload }) =>
      authedFetch<{ ok: true; file: PvFile }>(`/ap-invoices/${invoiceId}/files`, {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, mime: file.mime, dataBase64: file.dataBase64 }),
      }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['ap-invoice-files', vars.invoiceId] });
    },
  });
};

export const useDeleteApInvoiceFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ invoiceId, fileId }: { invoiceId: string; fileId: string }) =>
      authedFetch<{ ok: true }>(`/ap-invoices/${invoiceId}/files/${fileId}`, { method: 'DELETE' }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['ap-invoice-files', vars.invoiceId] });
    },
  });
};

/* The files in the order they print (finance, 7 Dec 2026). */
export const useReorderApInvoiceFiles = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ invoiceId, fileIds }: { invoiceId: string; fileIds: string[] }) =>
      authedFetch<{ ok: true }>(`/ap-invoices/${invoiceId}/files/order`, { method: 'PUT', body: JSON.stringify({ fileIds }) }),
    onSettled: (_d, _e, vars) => {
      void qc.invalidateQueries({ queryKey: ['ap-invoice-files', vars.invoiceId] });
    },
  });
};

export const fetchApInvoiceFileBlobUrl = (invoiceId: string, fileId: string): Promise<{ url: string; contentType: string }> =>
  fetchDocFileBlobUrl(`/ap-invoices/${invoiceId}/files/${fileId}`);
