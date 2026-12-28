import { writeFailed, writeFailedAs } from './mutation-error';

import { useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { piListParams } from './pi-list-export';
import { idempotentInit } from '../../../lib/idempotency';
import { serviceNotify } from './dialog-service';
import { ledgerSkipSentence } from './ledger-skip-words';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';
import { applyPiListMrpEnrichment, type EnrichablePiRow, type PiListMrpEnrichment } from '../../../lib/piListEnrichment';

export const usePurchaseInvoices = (status?: string) =>
  useQuery({
    queryKey: ['purchase-invoices', status ?? 'all'],
    queryFn: () => authedFetch<{ purchaseInvoices: any[] }>(`/purchase-invoices${status ? `?status=${status}` : ''}`),
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });

export const useSupplierPayablePis = (supplierId: string | null | undefined) =>
  useQuery({
    queryKey: ['purchase-invoices', 'payable', supplierId ?? ''],
    queryFn: () => authedFetch<{ purchaseInvoices: any[]; truncated?: boolean }>(
      `/purchase-invoices/payable?supplierId=${encodeURIComponent(supplierId!)}`,
    ),
    enabled: !!supplierId,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });

export function usePurchaseInvoicesPaged(params: { from?: string; to?: string; page: number; pageSize: number; status?: string; q?: string; sort?: string; creditorNames?: string[]; creditorCodes?: string[]; currencies?: string[] }) {
  const { page, pageSize, status, q, sort, creditorNames, creditorCodes, currencies, from, to } = params;
  const usp = piListParams({ status, q, sort, creditorNames, creditorCodes, currencies, from, to });
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return useQuery({
    queryKey: ['purchase-invoices-paged', page, pageSize, status ?? '', q ?? '', sort ?? '', JSON.stringify(creditorNames ?? []), JSON.stringify(creditorCodes ?? []), JSON.stringify(currencies ?? []), from ?? '', to ?? ''],
    queryFn: ({ signal }) => authedFetch<{ purchaseInvoices: any[]; total: number; page: number; pageSize: number; statusMoneySen?: Record<string, number>; statusCounts: { all: number; draft: number; posted: number; partial: number; paid: number; cancelled: number } & Partial<Record<'on_hold', number>> }>(`/purchase-invoices?${usp.toString()}`, { signal }),
    placeholderData: (prev: any) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

const ENRICH_CHUNK = 100;

export function usePiListMrpEnrichmentMap(
  piIds: string[],
  enabled: boolean,
): { byId: Map<string, PiListMrpEnrichment>; isFetching: boolean } {
  const chunks = useMemo(() => {
    const uniq = [...new Set(piIds.filter(Boolean))].sort();
    const out: string[][] = [];
    for (let i = 0; i < uniq.length; i += ENRICH_CHUNK) out.push(uniq.slice(i, i + ENRICH_CHUNK));
    return out;
  }, [piIds]);

  const results = useQueries({
    queries: chunks.map((chunk) => ({
      enabled: enabled && chunk.length > 0,
      queryKey: ['purchase-invoices-list-mrp-enrichment', chunk.join(',')],
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        authedFetch<{ enrichment: Record<string, PiListMrpEnrichment> }>(
          `/purchase-invoices/list-mrp-enrichment?piIds=${encodeURIComponent(chunk.join(','))}`,
          { signal },
        ),
      staleTime: 30_000,
      retry: retryUnlessClientError,
      retryDelay: 800,
    })),
  });

  const sig = results.map((r) => r.dataUpdatedAt).join('|');
  const isFetching = results.some((r) => r.isFetching);
  const byId = useMemo(() => {
    const map = new Map<string, PiListMrpEnrichment>();
    for (const r of results) {
      const e = r.data?.enrichment;
      if (e) for (const [k, v] of Object.entries(e)) map.set(k, v);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `results` is read through its `sig` (per-chunk dataUpdatedAt); depending on the array itself would rebuild every render.
  }, [sig]);

  return { byId, isFetching };
}

export function useEnrichedPiListRows<T extends EnrichablePiRow>(
  rows: T[],
  enabled: boolean,
): T[] {
  const piIds = useMemo(
    () => rows.map((r) => r.id).filter((x): x is string => !!x),
    [rows],
  );
  const { byId } = usePiListMrpEnrichmentMap(piIds, enabled);
  return useMemo(
    () => rows.map((r) => applyPiListMrpEnrichment(r, r.id ? byId.get(r.id) : undefined)),
    [rows, byId],
  );
}
type PurchaseInvoiceDetail = { purchaseInvoice: any; items: any[]; customerDos?: Array<{ id: string; do_number: string }> };
export const PURCHASE_INVOICE_REF: DocRefSpec<PurchaseInvoiceDetail> = {
  detailKey: (recordId) => ['purchase-invoice-detail', recordId],
  refKey: (docNumber) => ['purchase-invoice-ref', docNumber],
  fetchDetail: (ref) => authedFetch<PurchaseInvoiceDetail>(`/purchase-invoices/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.purchaseInvoice.id),
  docNumberOf: (detail) => detail.purchaseInvoice.invoice_number ?? null,
  pagePath: (ref) => `/scm/purchase-invoices/${encodeURIComponent(ref)}`,
};
export const usePurchaseInvoiceDetail = (ref: string | null) => useDocByRef(PURCHASE_INVOICE_REF, ref);
export function piNotBookedProblem(res: unknown): string | null {
  const ledger = (res as { ledger?: { posted?: boolean; status?: string; reason?: string | null } } | null | undefined)?.ledger;
  if (!ledger || ledger.posted !== false) return null;
  return `confirmed, but not booked to payables: ${ledgerSkipSentence(ledger.status, ledger.reason).replace(/\.$/, '')}`;
}

export const usePostPurchaseInvoice = ({ reportNotBooked = true }: { reportNotBooked?: boolean } = {}) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ledger?: { posted: false; status: string; reason: string | null } }>(`/purchase-invoices/${id}/post`, { method: 'PATCH' }),
    onSuccess: (data, id) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', id] });
      const problem = reportNotBooked ? piNotBookedProblem(data) : null;
      if (problem) serviceNotify({ title: 'Invoice confirmed, payables not updated', body: `${problem[0]!.toUpperCase()}${problem.slice(1)}.`, tone: 'error' });
    },
    onError: writeFailedAs('Purchase invoice not posted'),
  });
};
export const useCancelPurchaseInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch(`/purchase-invoices/${id}/cancel`, { method: 'PATCH' }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', id] });
    },
    onError: (err) => {
      serviceNotify({ title: 'Cancel invoice failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' });
    },
  });
};

/* `idempotencyKey` is OPTIONAL and must be destructured OUT of the body — the
   rest-spread would otherwise post it as a PI field. Pass one per PI intent (see
   lib/idempotency.ts): the middleware replays the first response — the SAME
   invoiceNumber — instead of booking the supplier's bill twice. Omitting it is
   exactly today's behaviour (the middleware no-ops).

   A duplicate PI is a payable the company does not owe; usePostPurchaseInvoice
   above then posts it to the accounts. */
export const useCreatePurchaseInvoice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { idempotencyKey?: string } & Record<string, unknown>) =>
      authedFetch<{ id: string; invoiceNumber: string }>(`/purchase-invoices`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['purchase-invoices'] }),
  });
};

export const useUpdatePurchaseInvoiceHeader = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: {
      id: string; supplierId?: string; supplierInvoiceRef?: string; invoiceDate?: string;
      dueDate?: string; currency?: string; notes?: string;
    }) => authedFetch<{ purchaseInvoice: any }>(`/purchase-invoices/${id}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
    },
  });
};

export const useUpdatePurchaseInvoiceItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId, ...body }: { id: string; itemId: string } & Record<string, unknown>) =>
      authedFetch<{ ok: true }>(`/purchase-invoices/${id}/items/${itemId}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
    },
  });
};

export const useDeletePurchaseInvoiceItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId }: { id: string; itemId: string }) =>
      authedFetch<void>(`/purchase-invoices/${id}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
    },
    onError: writeFailed,
  });
};

export const useAddPurchaseInvoiceItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      authedFetch<{ item: unknown }>(`/purchase-invoices/${id}/items`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-invoice-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
    },
  });
};
