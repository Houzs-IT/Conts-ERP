import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { AMENDMENT_APPROVALS_KEY } from '../../../hooks/useAmendmentApprovals';
import { invalidateSoLists } from './sales-order-queries';
import type { SoAmendmentHeaderChanges } from './so-amendment-header';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

/* What the VO list shows for a renovation VO (renovationVoListRead.ts). Null is a value the record does not hold, or
   money this role does not see. */
export type VoListSide = { qty: number | null; uom: string | null; unitPriceSen: number | null };
export type VoListDetail = {
  added: number;
  changed: number;
  removed: number;
  netSen: number | null;
  beforeSen: number | null;
  afterSen: number | null;
  signedName: string | null;
  signedAt: string | null;
  poFixes: Array<{ poNumber: string | null; action: 'AMEND' | 'CANCEL'; newQty: number | null; open: boolean }>;
  lines: Array<{ change: 'Added' | 'Changed' | 'Removed'; room: string | null; itemCode: string | null; description: string; before: VoListSide | null; after: VoListSide | null; amountSen: number | null }>;
};

export type AmendmentRow = {
  id: string;
  vo?: VoListDetail | null;
  so_doc_no: string;
  amendment_no: number | string | null;
  status: string;
  reason: string | null;
  requested_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  resolution?: 'REJECTED' | 'WITHDRAWN' | 'RENOVATION_VO' | null;
  rejection_reason?: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  edited_at?: string | null;
  edit_count?: number | null;
  /* Two-lane rework (2026-07-27, mig 0216): 'LINES' (product changes →
     Purchasing signs) | 'DELIVERY' (delivery/customer changes → Logistics
     signs). NULL on rows raised before the rework — those keep the legacy
     supplier-confirmed two-gate chain. */
  lane?: 'LINES' | 'DELIVERY' | string | null;
  lane_flag_note?: string | null;
  bound_pos?: Array<{ id: string; po_number: string; status: string }>;
  so_ref?: string | null;
  so_customer_so_no?: string | null;
  so_project?: string | null;
};

export type AmendmentLine = {
  id: string;
  amendment_id: string;
  sales_order_item_id: string | null;
  change_type: string;
  new_item_code: string | null;
  new_variants: unknown;
  new_qty: number | null;
  new_unit_price_sen: number | null;
  new_remark?: string | null;
  new_discount_sen?: number | null;
  old_snapshot: unknown;
};

export type AmendmentDetail = {
  amendment: AmendmentRow & Record<string, unknown> & {
    header_changes?: SoAmendmentHeaderChanges | null;
    old_header_snapshot?: SoAmendmentHeaderChanges | null;
  };
  lines: AmendmentLine[];
  salesOrder: { doc_no: string; status: string; revision: number } | null;
  purchaseOrders: Array<{ id: string; po_number: string; status: string }>;
  viewerIsRequester?: boolean;
  changes?: AmendmentChanges | null;
};

export type AmendmentChanges = {
  topic: string;
  rows: Array<{ lineIds: string[]; labels: string[]; facets: Array<{ kind: string; from: string | null; to: string | null }>; line: AmendmentLine }>;
};

export type SoRevisionRow = {
  id: string;
  revision: number;
  snapshot: unknown;
  created_at: string | null;
  created_by: string | null;
};

export type CreateAmendmentLine = {
  salesOrderItemId?: string;
  changeType: string;
  newItemCode?: string;
  newVariants?: unknown;
  newQty?: number;
  newMeasure?: number;
  newUnitPriceSen?: number;
  zeroPriceIntended?: true;
  newRemark?: string;
  newDiscountSen?: number;
  oldSnapshot?: unknown;
};

const invalidateAmendmentSideEffects = (
  qc: ReturnType<typeof useQueryClient>,
  id?: string,
) => {
  qc.invalidateQueries({ queryKey: ['amendments'] });
  if (id) qc.invalidateQueries({ queryKey: ['amendment-detail', id] });
  invalidateSoLists(qc);
  qc.invalidateQueries({ queryKey: ['mfg-sales-order-detail'] });
  qc.invalidateQueries({
    predicate: (q) => q.queryKey[0] === 'uq' && typeof q.queryKey[1] === 'string' && q.queryKey[1].startsWith('renovation'),
  });
  qc.invalidateQueries({ queryKey: ['mfg-purchase-orders'] });
  qc.invalidateQueries({ queryKey: ['mfg-purchase-order-detail'] });
  qc.invalidateQueries({ queryKey: ['po-amendments'] });
  qc.invalidateQueries({ queryKey: ['mfg-sales-order-audit-log'] });
  void qc.invalidateQueries({ queryKey: AMENDMENT_APPROVALS_KEY });
};

export const useAmendments = () => useQuery({
  queryKey: ['amendments'],
  queryFn: () => authedFetch<{ amendments: AmendmentRow[] }>(`/so-amendments`),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useSoAmendmentsForOrder = (docNo: string | undefined) => useQuery({
  queryKey: ['amendments', 'by-so', docNo],
  queryFn: () => authedFetch<{ amendments: AmendmentRow[] }>(`/so-amendments?soDocNo=${encodeURIComponent(docNo ?? '')}`),
  select: (response): AmendmentRow[] => [...response.amendments].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')),
  enabled: Boolean(docNo),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useAmendmentDetail = (id: string | null) => useQuery({
  queryKey: ['amendment-detail', id],
  queryFn: () => authedFetch<AmendmentDetail>(`/so-amendments/${id}`),
  enabled: Boolean(id),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useSoRevisions = (docNo: string | null) => useQuery({
  queryKey: ['so-revisions', docNo],
  queryFn: () => authedFetch<{ revisions: SoRevisionRow[] }>(`/mfg-sales-orders/${docNo}/revisions`),
  enabled: Boolean(docNo),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const usePoRevisions = (poId: string | null) => useQuery({
  queryKey: ['po-revisions', poId],
  queryFn: () => authedFetch<{ revisions: SoRevisionRow[] }>(`/mfg-purchase-orders/${poId}/revisions`),
  enabled: Boolean(poId),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export type AmendmentLane = 'LINES' | 'DELIVERY' | 'PRICE';
export type AmendmentLanePreview = {
  lanes: AmendmentLane[];
  perLane: Record<AmendmentLane, { lineCount: number; headerKeys: string[] }>;
  appliesNow?: boolean;
};
export type AmendmentLanePreviewArgs = {
  docNo: string;
  lines: CreateAmendmentLine[];
  headerChanges?: SoAmendmentHeaderChanges;
};
export const useAmendmentLanePreview = (args: AmendmentLanePreviewArgs | null) => useQuery({
  queryKey: ['so-amendment-lane-preview', args?.docNo ?? null,
    (args?.lines ?? []).map((l) => `${l.salesOrderItemId ?? ''}|${l.newItemCode ?? ''}`),
    Object.keys(args?.headerChanges ?? {}).sort()],
  queryFn: () => authedFetch<AmendmentLanePreview>(
    `/mfg-sales-orders/${args!.docNo}/amendments/lane-preview`,
    { method: 'POST', body: JSON.stringify({
      lines: args!.lines.map(({ oldSnapshot: _snap, ...l }) => ({
        salesOrderItemId: l.salesOrderItemId ?? null, changeType: l.changeType,
        newItemCode: l.newItemCode ?? null, newVariants: l.newVariants ?? null,
        newQty: l.newQty ?? null, newMeasure: l.newMeasure ?? null, newUnitPriceSen: l.newUnitPriceSen ?? null,
        newRemark: l.newRemark ?? null, newDiscountSen: l.newDiscountSen ?? null,
      })),
      headerChanges: args!.headerChanges ?? null,
    }) },
  ),
  enabled: args != null,
  staleTime: 60_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export type CreateAmendmentResult = {
  amendment: AmendmentRow;
  amendments?: AmendmentRow[];
  lanes?: string[];
  selfApprovable?: string[];
  autoApplied?: number;
  notApplied?: string[];
};

/* THE SHORTCUT THE SERVER OFFERS (owner 2026-09-24: 「如果是 Logistic admin 修改
   客户信息, Delivery Date - 无需 approver」). The create response lists the ids the
   RAISER may apply themselves — a DELIVERY half, header-only, raised by someone
   who holds that lane's approve key (backend shared/amendment-self-approve.ts
   decides; the approve route re-checks, so this list is an invitation and never
   an authorisation).

   The apply runs through the ORDINARY approve route, exactly as the approver's
   own click does, so every guard it carries stays where it is — the same reason
   a cancellation's final approval runs the document's own cancel rather than
   re-implementing it (vendor/scm/lib/use-cancel-request-actions.ts).

   A refused apply is NOT an error for the submit: the amendment exists and sits
   in the queue as REQUESTED, which is exactly where it sat before this existed,
   and the desk that raised it can still sign it. So the failure is swallowed
   here and reported as `autoApplied: 0` — the notice then says 'waiting for
   Logistic' instead of 'applied', which is the truth in that case.

   It lives in this ONE hook because all four surfaces that raise an amendment
   (SO detail, MobileNewSO, MobileDeliveryPlanning, DeliveryFieldsDrawer) call
   it — a chain written at the call sites would be four chains, and the one that
   drifted would be the one that left the row pending. */
async function createAmendmentThenApplyOwn(
  docNo: string,
  idempotencyKey: string | undefined,
  body: unknown,
): Promise<CreateAmendmentResult> {
  const created = await authedFetch<CreateAmendmentResult>(
    `/mfg-sales-orders/${docNo}/amendments`,
    idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
  );
  const ids = created.selfApprovable ?? [];
  if (ids.length === 0) return { ...created, autoApplied: 0, notApplied: [] };
  let autoApplied = 0;
  const notApplied: string[] = [];
  for (const id of ids) {
    try {
      await authedFetch(`/so-amendments/${id}/approve-so`, { method: 'PATCH' });
      autoApplied += 1;
    } catch {
      notApplied.push(id);
    }
  }
  return { ...created, autoApplied, notApplied };
}

export const useCreateAmendment = () => {
  const qc = useQueryClient();
  return useMutation({
    /* `idempotencyKey` is OPTIONAL and MUST be destructured out of the body —
       the rest-spread would otherwise post it as an amendment field. The
       amendment number is minted as `${docNo}/A${prior.length + 1}` (backend
       mfg-sales-orders.ts), the count+1 shape doc-no.ts warns about, so two
       in-flight submits can both read the same `prior.length`. The open-
       amendment 409 backstops the common case, but it is a check-then-act
       race, not a constraint — one key per amendment intent closes it. */
    mutationFn: ({ docNo, idempotencyKey, ...body }: {
      docNo: string;
      idempotencyKey?: string;
      reason?: string;
      lines: CreateAmendmentLine[];
      headerChanges?: SoAmendmentHeaderChanges;
    }) =>
      createAmendmentThenApplyOwn(docNo, idempotencyKey, body),
    onSuccess: (_, vars) => {
      invalidateAmendmentSideEffects(qc);
      qc.invalidateQueries({ queryKey: ['mfg-sales-order-detail', vars.docNo] });
    },
  });
};

export const useSupplierConfirm = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; ref: string; note?: string; attachmentKey?: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/supplier-confirm`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

export const useApproveSo = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      authedFetch<{
        amendment: AmendmentRow;
        revision: number;
        poFollowUps?: Array<{ poId: string; poNumber: string; amendmentId: string; amendmentNo: string }>;
        warnings?: string[];
      }>(`/so-amendments/${id}/approve-so`, { method: 'PATCH' }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

export const useApprovePo = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      authedFetch<{
        amendment: AmendmentRow;
        revisedPurchaseOrders: Array<{ poNumber: string; revision: number }>;
        warnings?: string[];
      }>(
        `/so-amendments/${id}/approve-po`, { method: 'PATCH' },
      ),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

export const useSendAmendment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/send`, { method: 'PATCH' }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

/* Reject — an APPROVER refusing the request. The reason is REQUIRED (the server
   400s without one): a refusal that does not say why leaves the requester
   guessing and resubmitting, which is the competing-documents problem that
   useWithdrawAmendment / useEditAmendment exist to end. */
export const useRejectAmendment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/reject`, {
        method: 'PATCH', body: JSON.stringify({ reason }),
      }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

export const useFlagAmendmentLane = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/flag-lane`, {
        method: 'PATCH', body: JSON.stringify({ note }),
      }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

/* Change approver — a SUPER ADMIN (the * wildcard) choosing which desk signs an
   open request. The server applies the same safety as the flag above and says
   why when it refuses. */
export const useChangeAmendmentLane = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, lane, note }: { id: string; lane: 'LINES' | 'DELIVERY' | 'PRICE'; note: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/lane`, {
        method: 'PATCH', body: JSON.stringify({ lane, note }),
      }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

/* Withdraw — the REQUESTER pulling their own request back, which reject cannot
   express (reject is gated to scm.amendment.approve_po, which a salesperson does
   not hold). REQUESTED only; the server refuses once anyone has acted on it. */
export const useWithdrawAmendment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      authedFetch<{ amendment: AmendmentRow }>(`/so-amendments/${id}/withdraw`, {
        method: 'PATCH', body: JSON.stringify({ reason }),
      }),
    onSuccess: (_, vars) => invalidateAmendmentSideEffects(qc, vars.id),
  });
};

