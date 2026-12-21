// TanStack Query hooks for Payment Vouchers (Phase 1-B, MYR).
//
// HOUZS VENDOR — port of the PV slice of 2990's apps/backend/src/lib/flow-queries.ts.
// Import boundary only: all reads/writes go through the vendored authedFetch
// (→ /api/scm/payment-vouchers…). A DRAFT PV is created here, posted to the GL
// from the detail page, and cancelled (which reverses the GL entry + any PI
// settlement).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_URL, authedFetch, humanApiError } from './authed-fetch';
import { readAuthToken } from '../../../lib/authToken';
import { companyHeader } from '../../../lib/activeCompany';
import {
  consumeCorrelated,
  correlateError,
  correlatedFetch,
  requestIdFromResponse,
} from '../../../lib/requestCorrelation';
import { idempotentInit } from '../../../lib/idempotency';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';
import { reportInBandFailure, type InBandFailure } from './mutation-error';
import { serviceNotify } from './dialog-service';

// baseQuery is a custom-hook factory — only ever called from use* hooks below.
// eslint-disable-next-line react-hooks/rules-of-hooks
const baseQuery = <T>(key: string[], path: string) => useQuery({
  queryKey: key,
  queryFn: () => authedFetch<T>(path),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

/** Conts: where a voucher's money goes; `others` when it pays claims to more than one account (chew, 16 Dec 2026). */
export type PayeeBank = { bankName: string; accountNo: string; accountName: string | null; others?: PayeeBank[] };

/* List row + detail shapes are loosely typed (accessors read by name), matching
   the PI/GRN list convention. */
export type PaymentVoucherRow = Record<string, unknown> & {
  id: string;
  pv_number: string;
  status: string;
  voucher_date: string | null;
  payee_name: string;
  total_sen?: number;
  currency?: string;
  exchange_rate?: string | number | null;
  credit_account_code?: string;
  supplier?: { id: string; code: string; name: string } | null;
  /* The owner's four layers (2026-09-02). No marks: raw Draft. submitted:
     Prepared (still editable). checked: locked, on Daily Bank's pending.
     approved: the approve posted the GL — status flips POSTED with it. */
  submitted_at?: string | null;
  submitted_by?: string | null;
  checked_at?: string | null;
  checked_by?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  /** What remains of this voucher's ADVANCE (paid ahead of any invoice, not
      yet knocked off) — the list paints such rows and offers a chip. 0 when
      none. Server: listPaymentVouchersHandler. */
  advance_remaining_sen?: number | null;
  /** The units and projects the voucher is for: its own lines' and those of the AP invoices it pays, each once (chew,
   *  4 Dec 2026; list only). */
  targets?: string[];
  /** The soonest "wanted by" of the payment requests the voucher pays (chew, 4 Dec 2026; list only). */
  wanted_on?: string | null;
  /** Who asked for it: the requesters of the payment requests it pays, whose claim it pays back, or who keeps the
   *  float it tops up (chew, 7 Dec 2026; list only). */
  requesters?: string[];
  /** Each requester's email, as Finance > Staff emails keeps it (finance, 11 Dec 2026; list only). */
  requester_emails?: string[];
  /** Conts (chew, 18 Nov 2026): where the money goes: the supplier's bank, or for a claim paid back the claim's or the
   *  person's saved bank (list only). */
  payee_bank?: PayeeBank | null;
};

export type PaymentVoucherAllocation = {
  id: string;
  amountSen: number;
  piId: string | null;
  invoiceNumber: string | null;
  supplierInvoiceRef: string | null;
  currency: string | null;
  totalSen: number | null;
  paidSen: number | null;
  status: string | null;
};

export const usePaymentVouchers = (status?: string) => baseQuery<{ paymentVouchers: PaymentVoucherRow[] }>(
  ['payment-vouchers', status ?? 'all'], `/payment-vouchers${status ? `?status=${status}` : ''}`,
);

export type PaymentVoucherListFilters = {
  chip?: string;
  q?: string;
  from?: string;
  to?: string;
  paidFrom?: string[];
  sort?: string;
  /** Payments or Utility bills (finance, 11 Dec 2026). */
  group?: 'payments' | 'utilities';
  /** Only the vouchers still to pay that fall due on this day (YYYY-MM-DD). */
  due?: string;
  /** Only the vouchers still to pay that fell due before this day (overdue). */
  overdue?: string;
  /** Only the vouchers still to pay due in the few days after this day (Due soon). */
  soon?: string;
};

const paymentVoucherListParams = (f: PaymentVoucherListFilters): URLSearchParams => {
  const usp = new URLSearchParams();
  if (f.chip && f.chip !== 'all') usp.set('chip', f.chip);
  if (f.q && f.q.trim()) usp.set('q', f.q.trim());
  if (f.from) usp.set('from', f.from);
  if (f.to) usp.set('to', f.to);
  if (f.paidFrom && f.paidFrom.length > 0) usp.set('paidFrom', JSON.stringify(f.paidFrom));
  if (f.sort) usp.set('sort', f.sort);
  if (f.group) usp.set('group', f.group);
  if (f.due) usp.set('due', f.due);
  if (f.overdue) usp.set('overdue', f.overdue);
  if (f.soon) usp.set('soon', f.soon);
  return usp;
};

/* Server paging: sending `page` switches GET /payment-vouchers to one page + `total`; the unpaged usePaymentVouchers above stays for its other readers. */
export const usePaymentVouchersPaged = (params: PaymentVoucherListFilters & { page: number; pageSize: number }) => {
  const { page, pageSize, ...filters } = params;
  const usp = paymentVoucherListParams(filters);
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return useQuery({
    queryKey: ['payment-vouchers', 'paged', page, pageSize, usp.toString()],
    queryFn: ({ signal }) => authedFetch<{ paymentVouchers: PaymentVoucherRow[]; total: number; page: number; pageSize: number; groupCounts?: { payments: number; utilities: number } }>(`/payment-vouchers?${usp.toString()}`, { signal }),
    placeholderData: (previous) => previous,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
};

/** How many vouchers still to pay fall due on a day (the list's "Due today" count; finance, 11 Dec 2026). */
export const usePaymentVouchersDueOn = (on: string) => useQuery({
  queryKey: ['payment-vouchers', 'due-on', on],
  queryFn: () => authedFetch<{ on: string; count: number; overdue?: number; soon?: number; soonDays?: number }>(`/payment-vouchers/due-on?on=${on}`),
  staleTime: 60_000,
  retry: retryUnlessClientError,
});

/* Every voucher the list's filters match, for Export: the same filters as the page, no page. */
export const fetchPaymentVouchersForExport = async (filters: PaymentVoucherListFilters): Promise<PaymentVoucherRow[]> => {
  const usp = paymentVoucherListParams(filters);
  usp.set('export', '1');
  const body = await authedFetch<{ paymentVouchers: PaymentVoucherRow[]; truncated?: boolean }>(`/payment-vouchers?${usp.toString()}`);
  if (body.truncated) throw new Error('Too many payment vouchers to export at once. Narrow the date range and export again.');
  return body.paymentVouchers;
};

/* The Payment listing (ported from Houzs): the vouchers to pay, a line each, with what each is for, the departments and
   projects its lines are for, and the bank it pays into. Server: GET /payment-vouchers/listing (payment-vouchers-listing.ts). */
export type PaymentListingStage = 'DRAFT' | 'PREPARED' | 'CHECKED' | 'POSTED' | 'CANCELLED';
export type PaymentListingRow = PaymentVoucherRow & {
  stage: PaymentListingStage;
  notes?: string | null;
  description_text?: string;
  departments?: string[];
  projects?: string[];
  pay_bank: string | null;
  pay_account_no: string | null;
  pay_account_name: string | null;
};
export type PaymentListing = { from: string | null; to: string; stages: PaymentListingStage[]; vouchers: PaymentListingRow[] };
export const usePaymentListing = (q: { from: string; to: string; stages: PaymentListingStage[] }) => useQuery({
  queryKey: ['payment-listing', q.from, q.to, q.stages.join(',')],
  queryFn: () => {
    const params = new URLSearchParams({ to: q.to, stages: q.stages.join(',') });
    if (q.from) params.set('from', q.from);
    return authedFetch<PaymentListing>(`/payment-vouchers/listing?${params.toString()}`);
  },
  enabled: q.stages.length > 0,
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

type PaymentVoucherDetail = {
  paymentVoucher: Record<string, unknown>;
  lines: Array<Record<string, unknown>>;
  allocations: PaymentVoucherAllocation[];
  /** The unit or project each line names, by line id (printed under its description). */
  lineTargets?: Record<string, string>;
  /** Conts: the number of the payment request or claim each line pays, by line id. */
  lineSources?: Record<string, string>;
};
export const PAYMENT_VOUCHER_REF: DocRefSpec<PaymentVoucherDetail> = {
  detailKey: (recordId) => ['payment-voucher-detail', recordId],
  refKey: (docNumber) => ['payment-voucher-ref', docNumber],
  fetchDetail: (ref) => authedFetch<PaymentVoucherDetail>(`/payment-vouchers/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.paymentVoucher.id),
  docNumberOf: (detail) => (detail.paymentVoucher.pv_number as string | null | undefined) ?? null,
  pagePath: (ref) => `/scm/payment-vouchers/${encodeURIComponent(ref)}`,
};
export const usePaymentVoucherDetail = (ref: string | null) => useDocByRef(PAYMENT_VOUCHER_REF, ref);

/* `idempotencyKey` is OPTIONAL and must be destructured OUT of the body — the
   rest-spread would otherwise post it as a voucher field. Pass one per voucher
   intent (see lib/idempotency.ts): the middleware replays the first response —
   the SAME pvNumber — instead of raising a second voucher to pay the same
   supplier. Omitting it is exactly today's behaviour (the middleware no-ops).

   NOT on fix/so-idempotency's list, and the omission is worth naming: this is
   the most literal money-out document in the app, and lib/idempotency.ts even
   cites this file — but for /post and /cancel, which "detect their own replay
   and echo back". CREATE has no such guard. The domain-idempotent note was about
   two OTHER endpoints and quietly read as if the file were covered. */
/* A voucher that posts, approves-and-posts or cancels moves money on the invoices it settles, the supplier's advances
   and the bank board, not only on itself. Every such write refreshes all of them, so a PI or AP bill never shows
   unpaid after its voucher posted (or paid after it was cancelled). */
const invalidatePvSettlement = (qc: ReturnType<typeof useQueryClient>, id: string) => {
  for (const k of ['payment-vouchers', 'purchase-invoices', 'purchase-invoice-detail', 'ap-invoices', 'ap-invoice',
    'supplier-advances', 'pv-reservations', 'daily-bank', 'journal-entries']) {
    void qc.invalidateQueries({ queryKey: [k] });
  }
  void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', id] });
};

export const useCreatePaymentVoucher = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { idempotencyKey?: string } & Record<string, unknown>) =>
      authedFetch<{ id: string; pvNumber: string }>(`/payment-vouchers`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
      // A new voucher reserves the invoices it names; the next voucher must not offer them again.
      void qc.invalidateQueries({ queryKey: ['pv-reservations'] });
    },
  });
};

export const useUpdatePaymentVoucher = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      authedFetch<{ paymentVoucher: Record<string, unknown> }>(`/payment-vouchers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', vars.id] });
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
    },
  });
};

/** What each line is for — account, description, sub-department, unit or project — changed at any stage, a posted
    voucher's journal entry in place (chew, 2 Dec 2026: 我要什么阶段都可以改). Never an amount. */
export const useUpdatePvLines = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, lines }: { id: string; lines: Array<Record<string, unknown>> }) =>
      authedFetch<{ ok: true; changed: number; journal: { id: string; jeNo: string; rewritten: boolean } | null }>(`/payment-vouchers/${id}/lines`, { method: 'PATCH', body: JSON.stringify({ lines }) }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', vars.id] });
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
    },
  });
};

export const usePostPaymentVoucher = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ok: true; jeNo?: string } & InBandFailure>(`/payment-vouchers/${id}/post`, { method: 'POST' }),
    onSuccess: (d, id) => { reportInBandFailure('Voucher posted, but not every step finished', d); invalidatePvSettlement(qc, id); },
  });
};

/* ── 预付挂在 supplier (2026-09-02) ───────────────────────────────────────────
   The open advances (vouchers that paid ahead, with money still on them) and
   the knock-off that spends one against real invoices. Applying posts
   NOTHING — both legs already live in AP — so only the PI side refreshes. */
export type SupplierAdvance = {
  id: number; supplier_id: string; pv_id: string; pv_number: string;
  amount_sen: number; applied_sen: number; remaining_sen: number; created_at: string;
};
export const useSupplierAdvances = (supplierId: string | null) => useQuery({
  queryKey: ['supplier-advances', supplierId ?? 'all'],
  queryFn: () => authedFetch<{ advances: SupplierAdvance[]; totalRemainingSen: number }>(
    `/payment-vouchers/advances/list${supplierId ? `?supplierId=${encodeURIComponent(supplierId)}` : ''}`,
  ),
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useApplyAdvance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pvId, allocations }: { pvId: string; allocations: Array<{ piId?: string; apInvoiceId?: string; amountSen: number }> }) =>
      authedFetch<{ ok: true; appliedSen: number; remainingSen: number }>(
        `/payment-vouchers/${pvId}/apply-advance`,
        { method: 'POST', body: JSON.stringify({ allocations }) },
      ),
    onSuccess: (_d, { pvId }) => {
      void qc.invalidateQueries({ queryKey: ['supplier-advances'] });
      void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', pvId] });
      void qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
      void qc.invalidateQueries({ queryKey: ['ap-invoices'] });
      void qc.invalidateQueries({ queryKey: ['ap-invoice'] });
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
    },
  });
};

export const useCancelPaymentVoucher = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<InBandFailure & {
      /** Conts (chew, 21 Dec 2026): its live copy pays the requests and claims it paid. */
      handedOver?: { pvNumber: string; papers: string[] };
    }>(`/payment-vouchers/${id}/cancel`, { method: 'POST' }),
    onSuccess: (d, id) => {
      reportInBandFailure('Voucher cancelled, but not every step finished', d);
      if (d?.handedOver) {
        const { pvNumber, papers } = d.handedOver;
        void serviceNotify({ title: `${pvNumber} pays ${papers.join(', ')} now`, body: `${pvNumber} is a copy of this voucher, so it takes over what this one paid. Do not pay it again.`, tone: 'info' });
      }
      invalidatePvSettlement(qc, id);
    },
  });
};

/* ── Phase 3: the approval cycle. Each mutation refreshes the list, the
   detail, and the Daily Bank board — a voucher entering or leaving the queue
   moves the board's "available" figure. */
const approvalMutation = (path: 'submit' | 'withdraw' | 'check' | 'approve' | 'post-now') => () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<InBandFailure>(`/payment-vouchers/${id}/${path}`, { method: 'POST' }),
    onSuccess: (d, id) => {
      // approve and post-now post the GL and settle invoices in the same request.
      if (path === 'approve' || path === 'post-now') {
        reportInBandFailure('Voucher posted, but not every step finished', d);
        return invalidatePvSettlement(qc, id);
      }
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
      void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', id] });
      void qc.invalidateQueries({ queryKey: ['daily-bank'] });
    },
  });
};
export const useSubmitPaymentVoucher = approvalMutation('submit');
export const useWithdrawPaymentVoucher = approvalMutation('withdraw');
export const useCheckPaymentVoucher = approvalMutation('check');
/* Approve posts the GL in the same request — the response is the post's. */
export const useApprovePaymentVoucher = approvalMutation('approve');
/* Conts: prepare, check, approve and post in one request (backend conts/pv-post-now.ts). */
export const usePostNowPaymentVoucher = approvalMutation('post-now');

export const useRejectPaymentVoucher = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      authedFetch(`/payment-vouchers/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['payment-vouchers'] });
      void qc.invalidateQueries({ queryKey: ['payment-voucher-detail', vars.id] });
      void qc.invalidateQueries({ queryKey: ['daily-bank'] });
    },
  });
};

/* ── Bill OCR (2026-09-02) — read incoming bills into voucher pre-fills.
   Each `bills` entry is ONE document; its files are its pages (the human
   groups pages at upload — the server never guesses). Nothing is written by
   this call. */
export type BillExtraction = {
  vendorName: string | null; vendorRegNo: string | null;
  /** proforma / quotation: not yet the real invoice. payment_proof (a transfer slip) / summary (a claim listing):
      read, but not a bill — the pile sets them aside (Houzs #5243). */
  documentKind: 'invoice' | 'bill' | 'receipt' | 'statement' | 'proforma' | 'quotation' | 'payment_proof' | 'summary' | 'unknown';
  /** One page of several separate purchases — each line is one purchase. Absent from an older reader. */
  severalReceipts?: boolean;
  invoiceNumber: string | null; invoiceDate: string | null; dueDate: string | null;
  currency: string; totalSen: number | null; sstSen: number | null;
  lines: Array<{ description: string | null; amountSen: number | null }>;
  /** What the bill is for, one line as printed; the bank account printed to pay into. Absent from an older reader. */
  summary?: string | null;
  payTo?: { bankName: string | null; accountNo: string | null; accountName: string | null } | null;
};
/* Vendor memory (mig 0341) — what the operator saved the LAST time this
   vendor was paid; the reader hands it back so the form can pre-fill the
   account (owner: 我想要你要有记忆…自动帮我填，选account 等等). */
export type VendorMemory = { payeeName: string | null; debitAccountCode: string | null; purpose: string | null; timesSeen: number };

export type ExtractedBill =
  | { index: number; ok: true; extraction: BillExtraction; supplierMatch: { id: string; code: string | null; name: string; confidence: 'exact' | 'contains' } | null; memory: VendorMemory | null }
  | { index: number; ok: false; reason: string };

/* FileReader, not buf→btoa: a chunked fromCharCode spread stack-overflows on a
   multi-megabyte PDF, and readAsDataURL hands back base64 in one move. */
export const fileToBase64 = (f: File): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onerror = () => { reject(new Error(`${f.name} could not be read from disk.`)); };
  r.onload = () => { resolve(String(r.result).split(',')[1] ?? ''); };
  r.readAsDataURL(f);
});

export const useExtractBills = () => useMutation({
  mutationFn: (bills: Array<{ files: Array<{ name: string; mime: string; dataBase64: string }> }>) =>
    authedFetch<{ bills: ExtractedBill[] }>(`/payment-vouchers/extract`, {
      method: 'POST', body: JSON.stringify({ bills }),
    }),
});

/* ── PV attachments (2026-09-03) — the bill LIVES with its voucher. Before
   this the scan flow read the bill and kept nothing, so there was no evidence
   to show or to print (owner: 我希望可以 print pv include ocr 的文件一起).
   Bytes stream through the Worker's R2 binding; scm.acc_pv_files (0352) is
   the index, sort_no = attach order = print order. */
export type PvFile = {
  id: string; file_name: string; mime: string;
  size_bytes: number; sort_no: number; created_at: string;
};
/* One file as the scan/upload paths carry it (same shape useExtractBills
   sends) — built once from the File and reused for read + attach. */
export type PvFilePayload = { name: string; mime: string; dataBase64: string };
/* What a voucher file may be — the server's PV_FILE_MIMES (pv-files.ts),
   as an <input accept>. */
export const PV_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

export const usePvFiles = (pvId: string | null) => useQuery({
  queryKey: ['pv-files', pvId],
  queryFn: () => authedFetch<{ files: PvFile[] }>(`/payment-vouchers/${pvId}/files`),
  enabled: !!pvId,
  retry: retryUnlessClientError,
});

export const useUploadPvFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pvId, file }: { pvId: string; file: PvFilePayload }) =>
      authedFetch<{ ok: true; file: PvFile }>(`/payment-vouchers/${pvId}/files`, {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, mime: file.mime, dataBase64: file.dataBase64 }),
      }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['pv-files', vars.pvId] });
    },
  });
};

export const useDeletePvFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pvId, fileId }: { pvId: string; fileId: string }) =>
      authedFetch<{ ok: true }>(`/payment-vouchers/${pvId}/files/${fileId}`, { method: 'DELETE' }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ['pv-files', vars.pvId] });
    },
  });
};

/* The files in the order they print (finance, 7 Dec 2026): the Files card's up and down arrows. */
export const useReorderPvFiles = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pvId, fileIds }: { pvId: string; fileIds: string[] }) =>
      authedFetch<{ ok: true }>(`/payment-vouchers/${pvId}/files/order`, { method: 'PUT', body: JSON.stringify({ fileIds }) }),
    onSettled: (_d, _e, vars) => {
      void qc.invalidateQueries({ queryKey: ['pv-files', vars.pvId] });
    },
  });
};

/* The authed byte fetch behind every attachment reader (authedFetch
   JSON-parses, so it can't carry these) — the voucher's files and, since
   2026-09-06, the AP invoice's (ap-invoice-queries.ts hands its own path
   in). Same Worker-proxy pattern as slip.ts's fetchSlipAsObjectUrl, reusing
   the exported API_URL instead of declaring another copy. */
async function fetchDocFileResponse(path: string): Promise<Response> {
  const token = readAuthToken();
  if (!token) throw new Error('Your session has expired — please sign in again.');
  let signal: AbortSignal | undefined;
  try { signal = AbortSignal.timeout(60_000); } catch { signal = undefined; } // pre-2022 browsers
  const res = await correlatedFetch(`${API_URL}${path}`, {
    headers: { authorization: `Bearer ${token}`, ...companyHeader() },
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  return res;
}

/* View one attachment as a blob object URL. The caller revokes it. */
export async function fetchDocFileBlobUrl(path: string): Promise<{ url: string; contentType: string }> {
  const res = await fetchDocFileResponse(path);
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
  return consumeCorrelated(res, async () => ({
    url: URL.createObjectURL(await res.blob()),
    contentType,
  }));
}
export const fetchPvFileBlobUrl = (pvId: string, fileId: string): Promise<{ url: string; contentType: string }> =>
  fetchDocFileBlobUrl(`/payment-vouchers/${pvId}/files/${fileId}`);

/* The print's merge lives ON THE WORKER (backend pv-files.ts print-bundle +
   lib/pdf-attach.ts): the stored bills are in R2 next door, and pdf-lib in
   the browser would cost ~200KB gzip against a bundle gate that allows one
   change +60. So the client posts the RENDERED voucher page(s) up — one
   part per voucher — and receives one finished PDF back: voucher A, A's
   files in sort order, voucher B, B's… Raw fetch (binary response;
   authedFetch JSON-parses). */
export async function fetchPvPrintBundle(parts: Array<{ pvId: string; voucherBase64: string }>): Promise<Blob> {
  const token = readAuthToken();
  if (!token) throw new Error('Your session has expired — please sign in again.');
  let signal: AbortSignal | undefined;
  try { signal = AbortSignal.timeout(120_000); } catch { signal = undefined; } // pre-2022 browsers
  const res = await correlatedFetch(`${API_URL}/payment-vouchers/print-bundle`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...companyHeader() },
    body: JSON.stringify({ parts }),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  return consumeCorrelated(res, () => res.blob());
}

/* Imperative twin of usePaymentVoucherDetail for the batch print (owner:
   可选多张 pv + document) — a loop over ticked rows has no hook to call, and
   each voucher must be CURRENT at print time, not a stale cache. */
export async function fetchPvPrintDetail(pvId: string): Promise<{
  paymentVoucher: Record<string, unknown>;
  lines: Array<Record<string, unknown>>;
  allocations: PaymentVoucherAllocation[];
  lineTargets?: Record<string, string>;
}> {
  return authedFetch(`/payment-vouchers/${pvId}`);
}

/** What UNPOSTED vouchers have already applied to each of a supplier's
    invoices (docs/bugs/0653) — the picker subtracts it, so an invoice a saved
    voucher already covers leaves the list (owner 2026-09-07: payment 已经分配了
    就不要显示). excludePvId keeps the voucher being edited out of its own way. */
export type PvReservations = { byPi: Record<string, number>; byApInvoice: Record<string, number>; holders: Record<string, string[]> };
export const NO_RESERVATIONS: PvReservations = { byPi: {}, byApInvoice: {}, holders: {} };
export const usePvReservations = (supplierId: string | null, excludePvId: string | null = null) => useQuery({
  queryKey: ['pv-reservations', supplierId ?? 'none', excludePvId ?? ''],
  queryFn: () => authedFetch<PvReservations>(
    `/payment-vouchers/reservations/list?supplierId=${encodeURIComponent(supplierId ?? '')}${excludePvId ? `&excludePvId=${encodeURIComponent(excludePvId)}` : ''}`,
  ),
  enabled: Boolean(supplierId),
  staleTime: 10_000,
  retry: retryUnlessClientError,
});

/* ── Customer Refund (payment-voucher.md §14) ─────────────────────────────
   The document a refund refunds — 认单为主: the operator names the Sales
   Order (any status) or the Sales Invoice (CANCELLED only), and the server
   answers with the customer, every payment it collected (booked = reached
   this ledger), the refunds already on it and the headroom. */
export type RefundPayment = { id: string; paidOn: string; method: string; provider: string | null; amountSen: number; booked: boolean };
export type RefundVoucherRow = { id: string; pvNumber: string; status: string; voucherDate: string; totalSen: number };
export type RefundSource = {
  type: 'SO' | 'SI';
  docNo: string;
  status: string | null;
  customer: { name: string | null; phone: string | null; customerId: string | null; debtorCode: string | null };
  payments: RefundPayment[];
  bookedSen: number;
  refunds: RefundVoucherRow[];
  refundedSen: number;
  refundableSen: number;
  /** Deposit invoices still standing on the order, and what is left on them
      (docs/bugs/0860). Optional only for the minute a newer screen reads an
      older server. */
  deposits?: { count: number; standingSen: number };
  eligible: boolean;
  reason: string | null;
};

export const useRefundSource = (type: 'SO' | 'SI', docNo: string, excludePvId: string | null = null) => useQuery({
  queryKey: ['pv-refund-source', type, docNo.trim(), excludePvId],
  enabled: docNo.trim().length > 0,
  retry: false,
  queryFn: () => authedFetch<{ source: RefundSource }>(
    `/payment-vouchers/refund-source?type=${type}&docNo=${encodeURIComponent(docNo.trim())}${excludePvId ? `&excludePvId=${encodeURIComponent(excludePvId)}` : ''}`,
  ),
});
