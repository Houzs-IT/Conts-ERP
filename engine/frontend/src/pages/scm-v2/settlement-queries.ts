import type { BankFollows } from './bank-follows';
import { useCallback } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { writeFailedAs } from '../../vendor/scm/lib/mutation-error';
import { retryUnlessClientError } from '../../lib/retryPolicy';

export type SettlementBucket = 'MATCHED' | 'NEEDS_CONFIRM' | 'UNMATCHED' | 'IGNORED';

export type AcquirerSetup = {
  code: string;
  display_name: string;
  statement_format: string | null;
  has_unique_ref: boolean | null;
  fee_method: string | null;
  date_tolerance_days: number;
  column_map: Record<string, string> | null;
  dates_have_no_year?: boolean;
  transit_account_code: string;
  fee_account_code: string;
  bank_account_code: string | null;
  is_active: boolean;
  ready: boolean;
  /** A receiving bank account is set FOR THIS COMPANY, so a payout can be
      booked. Separate from the ready flag because the same merchant pays different
      companies into different banks (owner: 例如pbb，在houzs 可能是maybank 收钱，
      但是在2990 是hong leong bank 收钱). */
  bankReady?: boolean;
  autoMatchable: boolean;
  so_names?: string[];
};

export type BankAccount = { account_code: string; account_name: string };

export type SettlementCandidate = {
  source: 'SOPAY' | 'SIPAY';
  id: string;
  docNo: string;
  paidOn: string;
  amountSen: number;
  approvalCode: string | null;
  customerName?: string | null;
  merchantProvider?: string | null;
  possible?: boolean;
  salesperson?: string | null;
  accountSheet?: string | null;
};

export type SettlementLink = {
  settlement_row_id: number;
  payment_source: string;
  payment_id: string;
  doc_no: string | null;
  amount_sen: number;
  paid_on?: string | null;
  customer_name?: string | null;
  approval_code?: string | null;
  salesperson?: string | null;
  account_sheet?: string | null;
};

export type RefreshedLink = { settlementRowId: number; paymentSource: string; paymentId: string; docNo: string | null; fromSen: number; toSen: number };

export type SettlementRow = {
  id: number;
  line_no: number;
  txn_date: string;
  ref: string | null;
  gross_sen: number;
  fee_sen: number;
  net_sen: number;
  bucket: SettlementBucket;
  match_reason: string | null;
  confirmed_at: string | null;
  posted_je_no: string | null;
  notes: string | null;
  linked: SettlementLink[];
  matched_with?: { leadRowId: number; lines: Array<{ rowId: number; lineNo: number; grossSen: number }>; grossSen: number } | null;
  candidates: SettlementCandidate[];
  comboHints: string[][];
  suggested?: SettlementCandidate[];
  clue: string | null;
  /** 'QR' for a DuitNow QR line (owner 2026-11-09: 0000PP 是 qr direct 去 bank
      的，不算卡机的): its sale is keyed Online and already in the bank, so it is
      linked, never posted. Null or absent: a card line. */
  channel?: 'QR' | null;
};

export type SettlementReceipt = {
  id: number;
  received_on: string;
  amount_sen: number;
  bank_ref: string | null;
  note: string | null;
  je_no: string | null;
  created_by: string | null;
};

export type SettlementBatch = {
  id: number;
  acquirer_code: string;
  file_name: string;
  period_from: string | null;
  period_to: string | null;
  row_count: number;
  gross_sen: number;
  fee_sen: number;
  net_sen: number;
  stated_net_sen: number | null;
  adjustment_sen: number;
  adjustment_je_no: string | null;
  confirmed_count?: number;
  open_count?: number;
  to_confirm_count?: number;
  to_choose_count?: number;
  no_record_count?: number;
  received_sen?: number;
  receipt_count?: number;
  outstanding_sen?: number;
  /** The day it was FULLY received; null while any of it is still out, so
      "partly in the bank" can never read as "in the bank". */
  received_on: string | null;
  receipts?: SettlementReceipt[];
  receiving_bank?: { code: string; name: string | null; configured: boolean };
  qr_count?: number;
  qr_gross_sen?: number;
  status: string;
  uploaded_by: string | null;
  created_at: string;
};

export const useAcquirerSetup = () => useQuery({
  queryKey: ['settlement-setup'],
  queryFn: () => authedFetch<{ acquirers: AcquirerSetup[]; bankAccounts: BankAccount[] }>(`/accounting/settlement/setup`),
  staleTime: 60_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useSaveAcquirerSetup = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...body }: {
      code: string;
      statementFormat?: string | null;
      hasUniqueRef?: boolean | null;
      feeMethod?: string | null;
      dateToleranceDays?: number;
      columnMap?: Record<string, string> | null;
      soNames?: string[];
      bankAccountCode?: string | null;
      transitAccountCode?: string;
      feeAccountCode?: string;
      isActive?: boolean;
    }) => authedFetch<{ ok: boolean }>(`/accounting/settlement/setup/${encodeURIComponent(code)}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settlement-setup'] }); },
    onError: writeFailedAs('Acquirer setup not saved'),
  });
};

export type MaintenanceCompany = { id: number; code: string; name: string };

export type MaintenanceMerchant = {
  code: string;
  display_name: string;
  statement_format: string | null;
  has_unique_ref: boolean | null;
  fee_method: string | null;
  date_tolerance_days: number;
  column_map: Record<string, string> | null;
  so_names?: string[];
  ready: boolean;
  autoMatchable: boolean;
  byCompany: Record<string, { enabled: boolean; linked: boolean; bankAccountCode: string | null; transitAccountCode?: string | null; feeAccountCode?: string | null } | undefined>;
};

export type MaintenanceBank = {
  account_code: string;
  account_name: string;
  byCompany: Record<string, { inChart: boolean; enabled: boolean; usedBy: string[] } | undefined>;
};

export type MaintenanceData = {
  companies: MaintenanceCompany[];
  merchants: MaintenanceMerchant[];
  banks: MaintenanceBank[];
  clearings?: Record<string, Array<{ account_code: string; account_name: string }> | undefined>;
  feeAccounts?: Record<string, Array<{ account_code: string; account_name: string }> | undefined>;
};

export const useSettlementMaintenance = () => useQuery({
  queryKey: ['settlement-maintenance'],
  queryFn: () => authedFetch<MaintenanceData>('/accounting/settlement/maintenance'),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

const invalidateMaintenance = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['settlement-maintenance'] });
  void qc.invalidateQueries({ queryKey: ['settlement-setup'] });
};

export const useSaveMaintenanceMerchant = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { companyId: number; code: string; enabled?: boolean; bankAccountCode?: string | null; transitAccountCode?: string; feeAccountCode?: string }) =>
      authedFetch<{ ok: boolean; created: boolean }>('/accounting/settlement/maintenance/merchant', {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMaintenance(qc),
    onError: writeFailedAs('Merchant not saved'),
  });
};

export const useSaveMaintenanceBank = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { companyId: number; accountCode: string; enabled: boolean }) =>
      authedFetch<{ ok: boolean }>('/accounting/settlement/maintenance/bank', {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMaintenance(qc),
  });
};

export type RematchResult = {
  ok: true;
  acquirerCode: string;
  reports: number;
  lines: number;
  matched: number;
  newlyMatched: number;
  released: number;
  failed: Array<{ rowId: number; reason: string }>;
};

export const useRematch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { companyId: number; acquirerCode: string }) =>
      authedFetch<RematchResult>('/accounting/settlement/rematch', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settlement-batches'] });
      void qc.invalidateQueries({ queryKey: ['settlement-batch'] });
      void qc.invalidateQueries({ queryKey: ['settlement-watchlist'] });
    },
  });
};

export const useSettlementBatches = () => useQuery({
  queryKey: ['settlement-batches'],
  queryFn: () => authedFetch<{ batches: SettlementBatch[] }>(`/accounting/settlement/batches`),
  staleTime: 15_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const BATCH_DETAIL_STALE_MS = 5 * 60_000;

const settlementBatchQuery = (batchId: number | null) => ({
  queryKey: ['settlement-batch', batchId],
  queryFn: () => authedFetch<{
    batch: SettlementBatch;
    acquirer: { code: string; hasUniqueRef: boolean | null; dateToleranceDays: number };
    buckets: Record<string, number>;
    rows: SettlementRow[];
    refreshedLinks?: RefreshedLink[];
  }>(`/accounting/settlement/batches/${batchId}`),
  staleTime: BATCH_DETAIL_STALE_MS,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useSettlementBatch = (batchId: number | null) => useQuery({
  ...settlementBatchQuery(batchId),
  enabled: batchId != null,
  refetchOnMount: 'always' as const,
});

export const useSettlementBatchRow = (batchId: number) => useQuery(settlementBatchQuery(batchId));

/** Several reports' lines on one screen (Payments not matched yet's merchant report
    lines): each report read exactly as Merchant Recon reads it, so the two say the
    same thing about a line. */
type BatchDetail = Awaited<ReturnType<ReturnType<typeof settlementBatchQuery>['queryFn']>>;
const combineDetails = (results: ReadonlyArray<{ data?: BatchDetail; isLoading: boolean; isError: boolean }>) => ({
  details: results.map((r) => r.data),
  loading: results.some((r) => r.isLoading),
  failed: results.some((r) => r.isError),
});
export const useSettlementBatchDetails = (batchIds: readonly number[]) => useQueries({
  queries: batchIds.map((id) => settlementBatchQuery(id)),
  combine: combineDetails,
});

export const useReadSettlementBatches = () => {
  const qc = useQueryClient();
  return useCallback(
    (ids: readonly number[]) => Promise.all(ids.map((id) => qc.ensureQueryData(settlementBatchQuery(id)))),
    [qc],
  );
};

export type UploadResult = {
  batchId: number;
  rows: number;
  skippedLines: number;
  alreadyOnReport: number;
  alreadyOnReportDetail: Array<{ lineNo: number; txnDate: string; ref: string; grossSen: number; batchId: number; fileName: string | null; lineNoThere: number }>;
  statedNetSen: number | null;
  adjustmentSen: number;
  grossSen: number; feeSen: number; netSen: number;
  qrLines?: number; qrSen?: number;
  periodFrom: string; periodTo: string;
  buckets: Record<string, number>;
};

export const useUploadStatement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      acquirerCode: string; fileName: string; content: string;
      summaryFeeSen?: number | null;
      statementMonth?: string | null;
    }) =>
      authedFetch<UploadResult>(`/accounting/settlement/batches`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settlement-batches'] }); },
  });
};

const invalidateAfterPosting = (qc: ReturnType<typeof useQueryClient>, postedTo: readonly number[]) => {
  void qc.invalidateQueries({ queryKey: ['settlement-batch'], type: 'active' });
  for (const id of postedTo) void qc.invalidateQueries({ queryKey: ['settlement-batch', id] });
  void qc.invalidateQueries({ queryKey: ['settlement-batches'] });
  void qc.invalidateQueries({ queryKey: ['settlement-watchlist'] });
  void qc.invalidateQueries({ queryKey: ['account-balances'] });
  void qc.invalidateQueries({ queryKey: ['control-check'] });
  void qc.invalidateQueries({ queryKey: ['daily-bank'] });
  void qc.invalidateQueries({ queryKey: ['finance-todo'] });
  void qc.invalidateQueries({ queryKey: ['bank-statement'] });
  void qc.invalidateQueries({ queryKey: ['bank-statements'] });
  void qc.invalidateQueries({ queryKey: ['bank-month'] });
  void qc.invalidateQueries({ queryKey: ['bank-months'] });
};

export const useConfirmSettlementRow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, ...body }: {
      rowId: number;
      matchReason: 'ref' | 'amount+date' | 'manual';
      payments: Array<{ source: string; id: string; docNo: string | null; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; status: string; jeNo?: string; bank?: BankFollows }>(
      `/accounting/settlement/rows/${rowId}/confirm`, { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: () => invalidateAfterPosting(qc, []),
  });
};

/* Several lines of one report against several payments — the customer swiped
   twice for two orders (owner 2026-11-03, option B). The sum of the payments
   must be the sum of the lines, to the sen. */
export const useConfirmSettlementGroup = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      rowIds: number[];
      payments: Array<{ source: string; id: string; docNo: string | null; amountSen: number }>;
    }) => authedFetch<{ ok: boolean; status: string; jeNo?: string; bank?: BankFollows }>(
      '/accounting/settlement/rows/confirm-together', { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: () => invalidateAfterPosting(qc, []),
  });
};

export const useReleaseSettlementRow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, payments }: { rowId: number; payments: string[] }) => authedFetch<{ ok: boolean; released: string[] }>(
      `/accounting/settlement/rows/${rowId}/release`, { method: 'POST', body: JSON.stringify({ payments }) },
    ),
    onSuccess: () => invalidateAfterPosting(qc, []),
  });
};

export const useUnconfirmSettlementRow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rowId: number) => authedFetch<{ ok: boolean; reversalJeNo?: string }>(
      `/accounting/settlement/rows/${rowId}/unconfirm`, { method: 'POST', body: '{}' },
    ),
    onSuccess: () => invalidateAfterPosting(qc, []),
  });
};

export type ConfirmMatchedResult = {
  attempted: number;
  confirmed: number;
  failed: Array<{ rowId: number; reason: string }>;
  statementCharge: { status: string; jeNo?: string } | null;
  bank?: BankFollows;
};

export const confirmMatchedBatch = (batchId: number) => authedFetch<ConfirmMatchedResult>(
  `/accounting/settlement/batches/${batchId}/confirm-matched`, { method: 'POST', body: '{}' },
);

export const useInvalidateAfterPosting = () => {
  const qc = useQueryClient();
  return (postedTo: readonly number[]) => invalidateAfterPosting(qc, postedTo);
};

export const useConfirmMatched = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: confirmMatchedBatch,
    onSuccess: (_r, batchId) => invalidateAfterPosting(qc, [batchId]),
    onError: writeFailedAs('Settlements not confirmed'),
  });
};

export const useMarkBatchReceived = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ batchId, receivedOn, amountSen }: { batchId: number; receivedOn: string; amountSen?: number }) =>
      authedFetch<{ ok: boolean; status: string; jeNo?: string; amountSen: number; receivedSen: number; outstandingSen: number }>(
        `/accounting/settlement/batches/${batchId}/received`,
        { method: 'POST', body: JSON.stringify({ receivedOn, amountSen }) },
      ),
    onSuccess: (_r, v) => invalidateAfterPosting(qc, [v.batchId]),
  });
};

export const useUndoReceipt = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (receiptId: number) =>
      authedFetch<{ ok: boolean; status: string; jeNo?: string }>(
        `/accounting/settlement/receipts/${receiptId}/undo`, { method: 'POST', body: '{}' },
      ),
    onSuccess: () => invalidateAfterPosting(qc, []),
    onError: writeFailedAs('Credit not removed'),
  });
};

export type PayoutDayState = 'AGREES' | 'DIFFERS' | 'REPORT_MISSING' | 'REPORT_NOT_RECONCILED';

export type PayoutDay = {
  settledOn: string;
  adviceNetSen: number;
  batchId: number | null;
  fileName: string | null;
  reportNetSen: number | null;
  differenceSen: number | null;
  reportOpenLines: number | null;
  chargeSen: number;
  chargeAccountCode: string | null;
  chargeNote: string | null;
  chargeJeNo: string | null;
  state: PayoutDayState;
};

export type ChargeAccount = { accountCode: string; accountName: string };

export type PayoutStatus = {
  netSen: number;
  days: PayoutDay[];
  readyToReceive: boolean;
  blockedBy: string | null;
};

export type Payout = {
  id: number;
  acquirer_code: string;
  file_name: string;
  advice_date: string | null;
  payee_bank: string | null;
  payee_account_no: string | null;
  gross_sen: number;
  commission_sen: number;
  net_sen: number;
  uploaded_by: string | null;
  status: PayoutStatus;
};

export const usePayouts = () => useQuery({
  queryKey: ['settlement-payouts'],
  queryFn: () => authedFetch<{
    payouts: Payout[];
    chargeAccounts: ChargeAccount[];
    feeAccountByAcquirer: Record<string, string | null>;
  }>(`/accounting/settlement/payouts`),
  staleTime: 15_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useChargeChoices = (enabled: boolean) => useQuery({
  queryKey: ['settlement-charge-accounts'],
  queryFn: () => authedFetch<{ chargeAccounts: ChargeAccount[]; feeAccountByAcquirer: Record<string, string | null> }>(`/accounting/settlement/charge-accounts`),
  enabled,
  staleTime: 60_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const usePostPayoutCharge = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payoutId, settledOn, ...body }: { payoutId: number; settledOn: string; amountSen?: number | null; accountCode: string; note: string }) =>
      authedFetch<{ ok: boolean; chargeSen: number; accountCode: string; jeNo: string }>(
        `/accounting/settlement/payouts/${payoutId}/days/${encodeURIComponent(settledOn)}/charge`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['journal-entries'] });
    },
  });
};

export const useUndoPayoutCharge = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payoutId, settledOn }: { payoutId: number; settledOn: string }) =>
      authedFetch<{ ok: boolean }>(
        `/accounting/settlement/payouts/${payoutId}/days/${encodeURIComponent(settledOn)}/charge`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['journal-entries'] });
    },
  });
};

export const useUploadPayoutAdvice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { acquirerCode: string; fileName: string; contentBase64: string }) =>
      authedFetch<{ ok: boolean; payoutId: number; status: PayoutStatus }>(`/accounting/settlement/payouts`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settlement-payouts'] }); },
  });
};

export const useIgnoreSettlementRow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, restore, notes }: { rowId: number; restore?: boolean; notes?: string | null }) =>
      authedFetch<{ ok: boolean }>(`/accounting/settlement/rows/${rowId}/ignore`, {
        method: 'POST', body: JSON.stringify({ restore: restore === true, notes: notes ?? null }),
      }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settlement-batch'], type: 'active' }); },
    onError: writeFailedAs('Line not updated'),
  });
};

export type Watchlist = {
  from: string; to: string; clean: boolean;
  recordedNotArrived: Array<SettlementCandidate & { ageDays: number; acquirerCode: string | null; salespersonName?: string | null; ref?: string | null; customer_so_no?: string | null }>;
  arrivedNotRecorded: Array<{ id: number; acquirer_code: string; txn_date: string; ref: string | null; gross_sen: number; notes: string | null }>;
};

export type AgeBucket = '0-7' | '8-14' | '15-30' | 'over-30';

export type InTransitLine = {
  acquirerCode: string | null;
  source: 'SOPAY' | 'SIPAY';
  paymentId: string;
  docNo: string;
  paidOn: string;
  amountSen: number;
  approvalCode: string | null;
  recordedBy: string | null;
  recordedById: string | null;
  ageDays: number;
  /** NOT_ON_A_STATEMENT  — the acquirer has not reported it yet.
   *  MATCHED_NOT_POSTED  — reported and matched, waiting to be confirmed.
   *  RECONCILED_NOT_PAID — confirmed (its fee is booked), payout not arrived;
   *                        amountSen is the NET for these, matching the ledger. */
  state: 'NOT_ON_A_STATEMENT' | 'MATCHED_NOT_POSTED' | 'RECONCILED_NOT_PAID';
};

export type InTransit = {
  from: string;
  to: string;
  totalSen: number;
  ageing: Record<string, Partial<Record<AgeBucket, { count: number; sen: number }>>>;
  lines: InTransitLine[];
};

export const useInTransit = () => useQuery({
  queryKey: ['settlement-in-transit'],
  queryFn: () => authedFetch<InTransit>(`/accounting/settlement/in-transit`),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useFindPayments = (rowId: number | null, q: string) => useQuery({
  queryKey: ['settlement-find', rowId, q],
  queryFn: () => authedFetch<{ q: string; payments: Array<SettlementCandidate & { possible: boolean; method: string }> }>(
    `/accounting/settlement/rows/${rowId}/find?q=${encodeURIComponent(q)}`,
  ),
  enabled: rowId != null,
  staleTime: 10_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useSettlementWatchlist = (params: { from?: string; to?: string; acquirer?: string } = {}) => {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.acquirer) qs.set('acquirer', params.acquirer);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return useQuery({
    queryKey: ['settlement-watchlist', suffix],
    queryFn: () => authedFetch<Watchlist>(`/accounting/settlement/watchlist${suffix}`),
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
};
