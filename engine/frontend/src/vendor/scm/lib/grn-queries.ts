import { useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { grnListParams } from './grn-list-export';
import { applyListMrpEnrichment, type EnrichableMrpRow, type ListMrpEnrichment } from '../../../lib/listMrpEnrichment';
import { idempotentInit } from '../../../lib/idempotency';
import { serviceNotify } from './dialog-service';
import { afterOnsiteConfirm } from './onsite-twin-queries';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';
import { writeFailed, writeFailedAs, reportInBandFailure } from './mutation-error';

/* ── Batch conversions ────────────────────────────────────────────────
   BOTH hooks below have ZERO callers as of 2026-07-17 (verified across every
   .ts/.tsx under frontend/src). fix/so-idempotency listed them as un-migrated
   creates; they were NOT migrated by fix/doc-idempotency, deliberately. Adding
   an `idempotencyKey` param that no call site can pass would protect nobody
   while reading as coverage — that IS the disease this whole line of work is
   fixing (the mechanism ships, nobody opts in). Wire the param IN the PR that
   wires a caller, not before.

   The LIVE `/grns/from-pos` surface is mobile/MobileConvertWizard.tsx, which
   calls the endpoint through a bare authedFetch rather than this hook — that is
   where the key was actually added. `/purchase-returns/from-grns` has no live
   caller at all on either side.

   If either is ever wired, a per-mount key is the CORRECT shape and safe: the
   response types below say so — N purchaseOrderIds collapse into ONE grnNumber
   (poCount/lineCount are counts of SOURCES, not of documents raised), and N
   grnIds into ONE returnNumber. One request, one document, so a replay returns
   that one document. That is the opposite of SoFromProducts, which loops N
   REQUESTS and must never share a key. */
export const useGrnFromPos = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { purchaseOrderIds: string[]; deliveryNoteRef?: string; notes?: string }) =>
      authedFetch<{ id: string; grnNumber: string; poCount: number; lineCount: number }>(
        `/grns/from-pos`, { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['mfg-purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['grns', 'outstanding-po-items'], refetchType: 'all' });
    },
    onError: writeFailedAs('GRN not created'),
  });
};

export const usePurchaseReturnFromGrns = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { grnIds: string[]; reason?: string; notes?: string }) =>
      authedFetch<{ id: string; returnNumber: string; grnCount: number; lineCount: number }>(
        `/purchase-returns/from-grns`, { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices', 'outstanding-grn-items'], refetchType: 'all' });
    },
    onError: writeFailedAs('Purchase return not created'),
  });
};

export const useGrns = (status?: string) =>
  useQuery({
    queryKey: ['grns', status ?? 'all'],
    queryFn: () => authedFetch<{ grns: any[] }>(`/grns${status ? `?status=${status}` : ''}`),
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });

export function useGrnsPaged(params: { from?: string; to?: string; page: number; pageSize: number; status?: string; q?: string; sort?: string; creditorNames?: string[]; creditorCodes?: string[]; currencies?: string[] }) {
  const { page, pageSize, status, q, sort, creditorNames, creditorCodes, currencies, from, to } = params;
  const usp = grnListParams({ status, q, sort, creditorNames, creditorCodes, currencies, from, to });
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return useQuery({
    queryKey: ['grns-paged', page, pageSize, status ?? '', q ?? '', sort ?? '', JSON.stringify(creditorNames ?? []), JSON.stringify(creditorCodes ?? []), JSON.stringify(currencies ?? []), from ?? '', to ?? ''],
    queryFn: ({ signal }) => authedFetch<{ grns: any[]; total: number; page: number; pageSize: number; statusMoneySen?: Record<string, number>; statusCounts: { all: number; draft: number; posted: number; cancelled: number } & Partial<Record<'on_hold', number>> }>(`/grns?${usp.toString()}`, { signal }),
    placeholderData: (prev: any) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

const GRN_ENRICH_CHUNK = 100;

export function useGrnListMrpEnrichmentMap(
  grnIds: string[],
  enabled: boolean,
): { byId: Map<string, ListMrpEnrichment>; isFetching: boolean } {
  const chunks = useMemo(() => {
    const uniq = [...new Set(grnIds.filter(Boolean))].sort();
    const out: string[][] = [];
    for (let i = 0; i < uniq.length; i += GRN_ENRICH_CHUNK) out.push(uniq.slice(i, i + GRN_ENRICH_CHUNK));
    return out;
  }, [grnIds]);

  const results = useQueries({
    queries: chunks.map((chunk) => ({
      enabled: enabled && chunk.length > 0,
      queryKey: ['grns-list-mrp-enrichment', chunk.join(',')],
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        authedFetch<{ enrichment: Record<string, ListMrpEnrichment> }>(
          `/grns/list-mrp-enrichment?grnIds=${encodeURIComponent(chunk.join(','))}`,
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
    const map = new Map<string, ListMrpEnrichment>();
    for (const r of results) {
      const e = r.data?.enrichment;
      if (e) for (const [k, v] of Object.entries(e)) map.set(k, v);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `results` is read through its `sig` (per-chunk dataUpdatedAt); depending on the array itself would rebuild every render.
  }, [sig]);

  return { byId, isFetching };
}

export function useEnrichedGrnListRows<T extends EnrichableMrpRow>(
  rows: T[],
  enabled: boolean,
): T[] {
  const grnIds = useMemo(
    () => rows.map((r) => r.id).filter((x): x is string => !!x),
    [rows],
  );
  const { byId } = useGrnListMrpEnrichmentMap(grnIds, enabled);
  return useMemo(
    () => rows.map((r) => applyListMrpEnrichment(r, r.id ? byId.get(r.id) : undefined)),
    [rows, byId],
  );
}
type GrnDetail = { grn: any; items: any[] };
export const GOODS_RECEIVED_REF: DocRefSpec<GrnDetail> = {
  detailKey: (recordId) => ['grn-detail', recordId],
  refKey: (docNumber) => ['grn-ref', docNumber],
  fetchDetail: (ref) => authedFetch<GrnDetail>(`/grns/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.grn.id),
  docNumberOf: (detail) => detail.grn.grn_number ?? null,
  pagePath: (ref) => `/scm/grns/${encodeURIComponent(ref)}`,
};
export const useGrnDetail = (ref: string | null) => useDocByRef(GOODS_RECEIVED_REF, ref);

export const useGrnDetails = (ids: string[]) => useQueries({
  queries: ids.map((id) => ({
    queryKey: ['grn-detail', id],
    queryFn: () => authedFetch<{ grn: any; items: any[] }>(`/grns/${id}`),
    staleTime: 30_000, retry: retryUnlessClientError, retryDelay: 800,
  })),
});
/* `idempotencyKey` is OPTIONAL and must be destructured OUT of the body — the
   rest-spread would otherwise post it as a GRN field. Pass one per GRN intent
   (see lib/idempotency.ts): the middleware replays the first response — the SAME
   grnNumber — instead of receiving the same goods twice. Omitting it is exactly
   today's behaviour (the middleware no-ops).

   Like suppliers-queries.ts, this file carried NO idempotency at all before
   2026-07-17 (fix/doc-idempotency). A duplicate GRN books stock IN twice and
   rolls the PO's received qty up twice — the on-hand lie the owner would only
   meet at a stock count. */
const invalidateGrnPoSide = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['mfg-purchase-orders'] });
  void qc.invalidateQueries({ queryKey: ['mfg-purchase-order-detail'] });
  void qc.invalidateQueries({ queryKey: ['inventory'] });
};
export const useCreateGrn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { idempotencyKey?: string } & Record<string, unknown>) =>
      authedFetch<{ id: string; grnNumber: string; movementErrors?: string[]; recountError?: string }>(`/grns`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: (data) => {
      reportInBandFailure('GRN saved, but the stock was not received', data);
      invalidateGrnPoSide(qc);
      return qc.invalidateQueries({ queryKey: ['grns'] });
    },
  });
};
export const usePostGrn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ grn?: unknown; movementErrors?: string[]; recountError?: string }>(`/grns/${id}/post`, { method: 'PATCH' }),
    onSuccess: (data, id) => {
      reportInBandFailure('GRN posted, but the stock was not received', data);
      invalidateGrnPoSide(qc);
      qc.invalidateQueries({ queryKey: ['grn-detail', id] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      afterOnsiteConfirm('grn', id, () => { void qc.invalidateQueries({ queryKey: ['onsite-twin', 'grn', id] }); void qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] }); });
    },
    onError: writeFailedAs('GRN not posted — the stock was NOT received'),
  });
};

export const useUpdateGrnHeader = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: {
      id: string; supplierId?: string; receivedAt?: string; deliveryNoteRef?: string;
      warehouseId?: string; notes?: string; currency?: string;
    }) => authedFetch<{ grn: any }>(`/grns/${id}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['grn-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
};

export const useAddGrnItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ grnId, ...body }: { grnId: string } & Record<string, unknown>) =>
      authedFetch<{ item: any; movementErrors?: string[] }>(`/grns/${grnId}/items`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: (data, vars) => {
      reportInBandFailure('Line added, but the stock was not received', data);
      invalidateGrnPoSide(qc);
      qc.invalidateQueries({ queryKey: ['grn-detail', vars.grnId] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
};

export const useUpdateGrnItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ grnId, itemId, ...body }: { grnId: string; itemId: string } & Record<string, unknown>) =>
      authedFetch<{ ok: true; movementErrors?: string[] }>(`/grns/${grnId}/items/${itemId}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (data, vars) => {
      reportInBandFailure('Line saved, but the stock was not adjusted', data);
      invalidateGrnPoSide(qc);
      qc.invalidateQueries({ queryKey: ['grn-detail', vars.grnId] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
};

export const useDeleteGrnItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ grnId, itemId }: { grnId: string; itemId: string }) =>
      authedFetch<void>(`/grns/${grnId}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['grn-detail', vars.grnId] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: writeFailed,
  });
};

export const useCancelGrn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ grn: any; cancelErrors?: string[] }>(`/grns/${id}/cancel`, { method: 'PATCH' }),
    onSuccess: (data, id) => {
      reportInBandFailure('GRN cancelled, but the stock was not reversed', data);
      invalidateGrnPoSide(qc);
      qc.invalidateQueries({ queryKey: ['grn-detail', id] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => {
      serviceNotify({ title: 'Cancel GRN failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' });
    },
  });
};

export const usePurchaseInvoiceFromGrn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (grnId: string) =>
      authedFetch<{ id: string; invoiceNumber: string }>(`/purchase-invoices/from-grn`, {
        method: 'POST', body: JSON.stringify({ grnId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-invoices'] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices', 'outstanding-grn-items'], refetchType: 'all' });
    },
    onError: writeFailedAs('Purchase invoice not created'),
  });
};

export const usePurchaseReturnFromGrn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ grnId, idempotencyKey }: { grnId: string; idempotencyKey?: string }) =>
      authedFetch<{ id: string; returnNumber: string }>(`/purchase-returns/from-grn`,
        idempotentInit(idempotencyKey, {
          method: 'POST', body: JSON.stringify({ grnId }),
        })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['grns'] });
      qc.invalidateQueries({ queryKey: ['purchase-invoices', 'outstanding-grn-items'], refetchType: 'all' });
    },
    onError: writeFailedAs('Purchase return not created'),
  });
};
