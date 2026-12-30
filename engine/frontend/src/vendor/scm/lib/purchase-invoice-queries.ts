// Vendored SLICE of apps/backend/src/lib/flow-queries.ts — the Purchase Invoice
// (PI) query/mutation surface the vendored PI pages call.
//
// Copied VERBATIM from the source flow-queries.ts PI section except for the
// boundary:
//   • import { authedFetch } from './authed-fetch' (the repointed vendored fetch
import { writeFailed, writeFailedAs } from './mutation-error';
//     → /api/scm).
//   • the dropped `import { supabase }` / `verified-save` machinery — none of the
//     PI hooks below reference it (they all go through authedFetch).
//   • serviceNotify (cancel onError toast) is the vendored dialog-service bridge.
//
// The picker hooks (useOutstandingGrnItems / useCreatePisFromGrnItems) already
// live in suppliers-queries.ts — NOT duplicated here; the from-GRN page imports
// useOutstandingGrnItems from there.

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
import { userErrorText } from '../../../lib/error-sentences';

/* ── Purchase Invoice ────────────────────────────────────────────────── */
export const usePurchaseInvoices = (status?: string) =>
  useQuery({
    queryKey: ['purchase-invoices', status ?? 'all'],
    queryFn: () => authedFetch<{ purchaseInvoices: any[] }>(`/purchase-invoices${status ? `?status=${status}` : ''}`),
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });

/* One supplier's invoices with money still owing, oldest first (GET /purchase-invoices/payable). Payment vouchers'
   Apply to PI reads this: the plain list above holds only the newest 500 invoices of every supplier. */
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

// Opt-in server-side pagination + search + sort + status-counts (mirrors
// useMfgSalesOrdersPaged). Sending `page` switches /purchase-invoices into its
// paginated contract ({ purchaseInvoices, total, page, pageSize, statusCounts });
// the legacy usePurchaseInvoices above (no page) still returns the historical
// unpaginated list. `status` is the resolved purchase_invoices.status DB value
// (UPPERCASE); each PI filter-pill bucket (draft/posted/partial/paid/cancelled)
// maps 1:1 to a single DB status, so no bucket needs dropping.
export function usePurchaseInvoicesPaged(params: { from?: string; to?: string; page: number; pageSize: number; status?: string; q?: string; sort?: string; creditorNames?: string[]; creditorCodes?: string[]; currencies?: string[] }) {
  const { page, pageSize, status, q, sort, creditorNames, creditorCodes, currencies, from, to } = params;
  // The filter half is shared with the two exports (pi-list-export.ts), so an
  // export can never be sent a different filter than the list it was pressed on.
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

/* Deferred PI-list enrichment — the MRP-derived columns (Assigned SO /
   Delivered) the list no longer computes on its critical path (see
   piListEnrichment.ts). Fired AFTER the list renders, for the PIs it just
   showed, and merged in by applyPiListMrpEnrichment. The ids are chunked at 100
   so the request stays bounded; each chunk is cached independently. The backend
   runs ONE company-wide computeMrp per request regardless of chunk size, so
   chunking costs only extra bounded row reads, never extra allocation work. */
const ENRICH_CHUNK = 100;

export function usePiListMrpEnrichmentMap(
  piIds: string[],
  enabled: boolean,
): { byId: Map<string, PiListMrpEnrichment>; isFetching: boolean } {
  // Sort so chunk cache keys stay stable across renders (row order can shift
  // under a re-sort without changing which PIs are on screen).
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

  // Signature over the per-chunk update timestamps: rebuild the merged map only
  // when a chunk's data actually changes, not on every parent render.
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

/* The overlay the PI list applies: take the rows the list endpoint returned
   (without the MRP-derived columns), fetch the deferred enrichment for their
   ids, and return the healed rows. */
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
// customerDos = OUR delivery order(s) this purchase covers, resolved
// server-side through the so_item_id chain (back-to-back POs only).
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
/* PATCH /purchase-invoices/:id/post can answer 200 with the invoice confirmed
   but its payables entry refused (`ledger.posted === false`). Null when booked. */
export function piNotBookedProblem(res: unknown): string | null {
  const ledger = (res as { ledger?: { posted?: boolean; status?: string; reason?: string | null } } | null | undefined)?.ledger;
  if (!ledger || ledger.posted !== false) return null;
  return `confirmed, but not booked to payables: ${ledgerSkipSentence(ledger.status, ledger.reason).replace(/\.$/, '')}`;
}

/** `reportNotBooked: false` for a caller that tells the operator itself (New PI). */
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
    /* The AP commit had no error path until 2026-08-21, while every sibling in
       this file (cancel, record payment, delete item) had one. Its two call
       sites pass no per-call `onError`, and the global MutationCache carries
       only `onSuccess`, so a refused post left the operator believing the
       liability was booked. */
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
      serviceNotify({ title: 'Cancel invoice failed', body: userErrorText(err, 'Refresh to check, then try again.'), tone: 'error' });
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

/* ── PI PO-clone CRUD (mirror the GRN/PR header + line item hooks) ──────────
   PATCH /purchase-invoices/:id (header), POST/PATCH/DELETE
   /purchase-invoices/:id/items[/:itemId]. Each invalidates the PI detail
   (['purchase-invoice-detail', id]) + list (['purchase-invoices']) — the same
   query keys usePurchaseInvoiceDetail + usePurchaseInvoices read. */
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

/* T12 — free-add a NEW line to an existing PI (PI is free-entry, grnId:null is
   first-class). POST /purchase-invoices/:id/items already accepts the full line
   payload (itemCode/materialName/itemGroup/variants + qty/price) and
   server-recomputes description2. Mirrors useAddGrnItem; invalidates the same
   keys usePurchaseInvoiceDetail + usePurchaseInvoices read. */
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
