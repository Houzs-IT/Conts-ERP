import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailed, writeFailedAs } from './mutation-error';
import { idempotentInit } from '../../../lib/idempotency';
import { serviceNotify } from './dialog-service';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';

type WithMovementErrors = { movementErrors?: string[] };

const reportMovementErrors = (title: string, res: WithMovementErrors | undefined | void): void => {
  const errs = res?.movementErrors;
  if (!errs?.length) return;
  writeFailedAs(title)(new Error(
    `${errs.join('\n')}\n\n` +
    'The document is saved. Stock was NOT adjusted for this change — tell IT so the ledger can be repaired.',
  ));
};

export const usePurchaseReturns = (status?: string) =>
  useQuery({
    queryKey: ['purchase-returns', status ?? 'all'],
    queryFn: () => authedFetch<{ purchaseReturns: any[] }>(
      `/purchase-returns${status ? `?status=${status}` : ''}`,
    ),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });

type PurchaseReturnDetail = { purchaseReturn: any; items: any[] };
export const PURCHASE_RETURN_REF: DocRefSpec<PurchaseReturnDetail> = {
  detailKey: (recordId) => ['purchase-return-detail', recordId],
  refKey: (docNumber) => ['purchase-return-ref', docNumber],
  fetchDetail: (ref) => authedFetch<PurchaseReturnDetail>(`/purchase-returns/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.purchaseReturn.id),
  docNumberOf: (detail) => detail.purchaseReturn.return_number ?? null,
  pagePath: (ref) => `/scm/purchase-returns/${encodeURIComponent(ref)}`,
};
export const usePurchaseReturnDetail = (ref: string | null) => useDocByRef(PURCHASE_RETURN_REF, ref);

/* The pool a PO-sourced return draws from (2026-08-21): the PO's POSTED GRN
   lines with remaining (accepted − returned) > 0, each carrying its grnItemId
   so the created return is capped, consumes the receipt, and deducts the
   RECEIVING warehouse — not the company default. HOUZS-only addition (no
   source twin yet); port to 2990 with the page that reads it. */
export type ReturnableGrnLine = {
  grnItemId: string; grnNumber: string | null; materialKind: string | null;
  itemCode: string; materialName: string | null; itemGroup: string | null;
  variants: Record<string, unknown> | null; unitPriceSen: number;
  rejectionReason: string | null; remaining: number;
};
export const useReturnableGrnLines = (poId: string | null) => useQuery({
  queryKey: ['pr-returnable-grn-lines', poId],
  queryFn: () => authedFetch<{ lines: ReturnableGrnLine[]; supplierId: string | null }>(
    `/purchase-returns/returnable-grn-lines?poId=${encodeURIComponent(poId as string)}`,
  ),
  enabled: Boolean(poId), staleTime: 15_000, retry: retryUnlessClientError,
});

/* `idempotencyKey` is OPTIONAL and must be destructured OUT of the body — the
   rest-spread would otherwise post it as a return field. Pass one per return
   intent (see lib/idempotency.ts): the middleware replays the first response —
   the SAME returnNumber — instead of returning the goods twice. Omitting it is
   exactly today's behaviour (the middleware no-ops).

   Load-bearing here in particular: as the onSuccess note below records, this
   POST creates the return ALREADY POSTED and writes the stock OUT inline, so a
   duplicate does not sit harmlessly as a draft — it moves stock a second time. */
export const useCreatePurchaseReturn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { idempotencyKey?: string } & Record<string, unknown>) =>
      authedFetch<{ id: string; returnNumber: string } & WithMovementErrors>(`/purchase-returns`,
        idempotentInit(idempotencyKey, {
          method: 'POST', body: JSON.stringify(body),
        })),
    onSuccess: (data) => {
      reportMovementErrors('Return created, but stock did not move', data);
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
};

export const usePostPurchaseReturn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch(`/purchase-returns/${id}/post`, { method: 'PATCH' }),
    /* No ['inventory'] here: post-DRAFT-removal this route is a backward-compat
       no-op — it 200s an already-POSTED return WITHOUT re-writing movements
       (that would double-debit) or 409s. The create already moved the stock. */
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', id] });
    },
  });
};

export const useCompletePurchaseReturn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, creditNoteRef }: { id: string; creditNoteRef?: string }) =>
      authedFetch(`/purchase-returns/${id}/complete`, {
        method: 'PATCH', body: JSON.stringify({ creditNoteRef }),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', vars.id] });
    },
    onError: writeFailed,
  });
};

export const useCancelPurchaseReturn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch(`/purchase-returns/${id}/cancel`, { method: 'PATCH' }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', id] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => {
      serviceNotify({ title: 'Cancel return failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' });
    },
  });
};

export const useUpdatePurchaseReturnHeader = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: {
      id: string; supplierId?: string; returnDate?: string; reason?: string;
      creditNoteRef?: string; notes?: string;
    }) => authedFetch<{ purchaseReturn: any }>(`/purchase-returns/${id}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
    },
    onError: writeFailed,
  });
};

export const useUpdatePurchaseReturnItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId, ...body }: { id: string; itemId: string } & Record<string, unknown>) =>
      authedFetch<{ ok: true } & WithMovementErrors>(`/purchase-returns/${id}/items/${itemId}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (data, vars) => {
      reportMovementErrors('Line saved, but stock did not move', data);
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: writeFailed,
  });
};

export const useDeletePurchaseReturnItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId }: { id: string; itemId: string }) =>
      authedFetch<{ ok: true } & WithMovementErrors>(`/purchase-returns/${id}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (data, vars) => {
      reportMovementErrors('Line deleted, but stock did not come back', data);
      qc.invalidateQueries({ queryKey: ['purchase-return-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['purchase-returns'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: writeFailedAs('Line not deleted'),
  });
};
