import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

export type NoteKind = 'CN' | 'DN' | 'SCN';
export type NoteStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

export type CreditNote = {
  id: string; note_number: string; kind: NoteKind;
  party_type: 'CUSTOMER' | 'SUPPLIER'; party_code: string | null; party_name: string | null;
  supplier_id: string | null; so_doc_no: string | null; sales_invoice_id: string | null;
  ap_invoice_id: string | null; purchase_invoice_id: string | null; source_doc_no: string | null;
  sales_invoice_number?: string | null;
  note_date: string; total_sen: number; reason: string | null; notes: string | null;
  status: NoteStatus; je_no: string | null;
  created_at: string; created_by: string | null; posted_at: string | null; cancelled_at: string | null;
  appliedSen?: number; unusedSen?: number;
  depositPaper?: DepositPaperKind | null;
};
export type CreditNoteLine = { id: string; line_no: number; description: string | null; account_code: string; amount_sen: number };
export type CreditNoteLineInput = { description?: string | null; accountCode?: string | null; amountSen: number };
export type CreditNoteCreate = {
  kind: NoteKind; noteDate: string; reason?: string | null; sourceDocNo?: string | null; notes?: string | null;
  soDocNo?: string | null; salesInvoiceId?: string | null; partyName?: string | null; partyCode?: string | null;
  supplierId?: string | null; lines: CreditNoteLineInput[];
  allocations?: KnockOffTarget[];
};

export type CreditDocKind = 'PI' | 'API' | 'SI';
export type DepositPaperKind = 'closes' | 'refund' | 'move';
export type CreditAllocation = {
  id: string; kind: CreditDocKind; docId: string; number: string | null;
  docDate?: string | null; docTotalSen?: number | null;
  amountSen: number; appliedSen: number; createdAt: string | null; createdBy: string | null;
};
export type KnockOffRow = {
  kind: CreditDocKind; id: string; number: string; invoiceRef: string | null; invoiceDate: string | null;
  totalSen: number;
  /** What the invoice owes before THIS note — the most the note can take from it. */
  owedSen: number;
  noteSen: number;
  status: string;
};
export type KnockOffTarget = { kind: CreditDocKind; id: string; amountSen: number };
export type NoteKnockOff = {
  rows: KnockOffRow[]; totalSen: number; takenSen: number; leftSen: number; posted: boolean;
  refusal?: string;
};
export type CreditNoteDetail = {
  note: CreditNote; lines: CreditNoteLine[];
  allocations?: CreditAllocation[]; appliedSen?: number; leftSen?: number;
  depositPaper?: { kind: DepositPaperKind; di: string | null } | null;
};

const KEY = 'credit-notes';
const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: [KEY] });
  void qc.invalidateQueries({ queryKey: ['sales-invoices'] });
  void qc.invalidateQueries({ queryKey: ['outstanding'] });
  void qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
  void qc.invalidateQueries({ queryKey: ['ap-invoices'] });
  void qc.invalidateQueries({ queryKey: ['journal-entries'] });
  void qc.invalidateQueries({ queryKey: ['gl-entries'] });
};

export const useCreditNotes = (kind: NoteKind | 'ALL', status: NoteStatus | 'ALL', paging?: { page: number; pageSize: number }) => useQuery({
  queryKey: [KEY, kind, status, paging?.page ?? null, paging?.pageSize ?? null],
  queryFn: ({ signal }) => authedFetch<{ rows: CreditNote[]; total?: number }>(
    `/credit-notes?kind=${kind === 'ALL' ? '' : kind}&status=${status === 'ALL' ? '' : status}${paging ? `&page=${paging.page}&pageSize=${paging.pageSize}` : ''}`,
    { signal },
  ),
  placeholderData: paging ? keepPreviousData : undefined,
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useCreditNoteDetail = (id: string | null) => useQuery({
  queryKey: [KEY, 'detail', id],
  enabled: id != null,
  queryFn: () => authedFetch<CreditNoteDetail>(`/credit-notes/${id}`),
  staleTime: 0,
  retry: retryUnlessClientError,
});

export const useCreateCreditNote = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: CreditNoteCreate & { idempotencyKey?: string }) =>
      authedFetch<{ ok: boolean; note: CreditNote }>('/credit-notes', idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => invalidate(qc),
  });
};

export const useUpdateCreditNote = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; noteDate?: string; reason?: string | null; sourceDocNo?: string | null; notes?: string | null; lines?: CreditNoteLineInput[]; allocations?: KnockOffTarget[] }) =>
      authedFetch<{ ok: boolean; note: CreditNote }>(`/credit-notes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => invalidate(qc),
  });
};

export const usePostCreditNote = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{
      ok: boolean; jeNo: string; status: string;
      applied?: Array<{ kind: CreditDocKind; id: string; number: string; appliedSen: number }>; notApplied?: string;
    }>(`/credit-notes/${id}/post`, { method: 'POST', body: '{}' }),
    onSuccess: () => invalidate(qc),
  });
};

export const useCancelCreditNote = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ok: boolean }>(`/credit-notes/${id}/cancel`, { method: 'POST', body: '{}' }),
    onSuccess: () => invalidate(qc),
  });
};

export const useCreditNoteKnockOff = (noteId: string | null) => useQuery({
  queryKey: [KEY, 'knock-off', noteId],
  enabled: !!noteId,
  queryFn: () => authedFetch<NoteKnockOff>(`/credit-notes/${noteId}/knock-off`),
  staleTime: 0,
  retry: retryUnlessClientError,
});

export const useSetCreditNoteAllocations = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ noteId, targets }: { noteId: string; targets: KnockOffTarget[] }) =>
      authedFetch<{ ok: boolean; short: Array<{ number: string; askedSen: number; appliedSen: number }> }>(`/credit-notes/${noteId}/allocations`, { method: 'PUT', body: JSON.stringify({ targets }) }),
    onSuccess: async () => {
      invalidate(qc);
      await qc.invalidateQueries({ queryKey: [KEY, 'knock-off'] });
    },
  });
};
