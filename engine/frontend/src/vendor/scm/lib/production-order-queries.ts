import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { poListParams, type PoListFilterParams } from './po-list-export';
import { writeFailed, writeFailedAs } from './mutation-error';
import { idempotentInit } from '../../../lib/idempotency';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';
import type { Currency, MaterialKind, PoHeaderRow, PoItemRow, PoStatus } from './suppliers-queries';
export type { PoHeaderRow, PoItemRow } from './suppliers-queries';

export function useProductionOrders(opts?: { status?: PoStatus; supplierId?: string }) {
  return useQuery({
    queryKey: ['production-orders', opts?.status ?? 'all', opts?.supplierId ?? 'all'],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (opts?.status) params.set('status', opts.status);
      if (opts?.supplierId) params.set('supplierId', opts.supplierId);
      const res = await authedFetch<{ purchaseOrders: PoHeaderRow[] }>(
        `/production-orders${params.toString() ? `?${params.toString()}` : ''}`,
      );
      return res.purchaseOrders;
    },
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

export type PoStatusCounts = {
  all: number;
  draft: number;
  outstanding?: number;
  open: number;
  partial: number;
  received: number;
  cancelled: number;
  on_hold?: number;
  pending?: number;
  in_progress?: number;
  overdue?: number;
  completed?: number;
};
export function useProductionOrdersPaged(params: { page: number; pageSize: number; status?: string; supplierId?: string; q?: string; sort?: string; creditorNames?: string[]; creditorCodes?: string[]; currencies?: string[]; docDates?: string[] }) {
  const { page, pageSize, status, supplierId, q, sort, creditorNames, creditorCodes, currencies, docDates } = params;
  const usp = poListParams({ status, supplierId, q, sort, creditorNames, creditorCodes, currencies, docDates });
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return useQuery({
    queryKey: ['production-orders-paged', page, pageSize, status ?? '', supplierId ?? '', q ?? '', sort ?? '', JSON.stringify(creditorNames ?? []), JSON.stringify(creditorCodes ?? []), JSON.stringify(currencies ?? []), JSON.stringify(docDates ?? [])],
    queryFn: ({ signal }) => authedFetch<{ purchaseOrders: PoHeaderRow[]; total: number; page: number; pageSize: number; statusCounts: PoStatusCounts }>(`/production-orders?${usp.toString()}`, { signal }),
    placeholderData: (prev: any) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

export type PoListFacets = Record<'supplier' | 'creditor_code' | 'currency' | 'po_date', Array<[string, number]>>;
export function usePoListFacets(f: PoListFilterParams) {
  const usp = poListParams({ ...f, sort: undefined });
  return useQuery({
    queryKey: ['production-orders-facets', usp.toString()],
    queryFn: ({ signal }) => authedFetch<{ facets: PoListFacets }>(`/production-orders/facets?${usp.toString()}`, { signal }),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

const PO_ENRICH_CHUNK = 100;


export function useEnrichedPoListRows<T>(rows: T[], _enabled: boolean): T[] {
  return rows;
}

type ProductionOrderDetail = { purchaseOrder: PoHeaderRow; items: PoItemRow[] };
export const PRODUCTION_ORDER_REF: DocRefSpec<ProductionOrderDetail> = {
  detailKey: (recordId) => ['production-order-detail', recordId],
  refKey: (docNumber) => ['production-order-ref', docNumber],
  fetchDetail: (ref) => authedFetch<ProductionOrderDetail>(`/production-orders/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.purchaseOrder.id),
  docNumberOf: (detail) => detail.purchaseOrder.po_number,
  pagePath: (ref) => `/scm/production-orders/${encodeURIComponent(ref)}`,
};
export const useProductionOrderDetail = (ref: string | null) => useDocByRef(PRODUCTION_ORDER_REF, ref);

export const fetchProductionOrderDetail = (id: string) =>
  authedFetch<{ purchaseOrder: PoHeaderRow; items: PoItemRow[] }>(`/production-orders/${id}`);

export type NewPoItem = {
  materialKind: MaterialKind;
  itemCode: string;
  materialName: string;
  supplierSku?: string;
  qty: number;
  unitPriceSen: number;
  bindingId?: string;
  notes?: string;
  itemGroup?: string;
  description?: string;
  description2?: string;
  uom?: string;
  discountSen?: number;
  unitCostSen?: number;
  gapInches?: number | null;
  divanHeightInches?: number | null;
  divanPriceSen?: number;
  legHeightInches?: number | null;
  legPriceSen?: number;
  customSpecials?: unknown;
  lineSuffix?: string;
  specialOrderPriceSen?: number;
  variants?: Record<string, unknown>;
  deliveryDate?: string | null;
  warehouseId?: string | null;
  supplierDeliveryDate2?: string | null;
  supplierDeliveryDate3?: string | null;
  supplierDeliveryDate4?: string | null;
  soItemId?: string | null;
};

export type OutstandingSoItem = {
  soItemId:       string;
  soDocNo:        string;
  debtorName:     string | null;
  branding:       string | null;
  soStatus:       string;
  soDate:         string;
  deliveryDate:   string | null;
  itemCode:       string;
  description:    string | null;
  itemGroup:      string;
  qty:            number;
  poQtyPicked:    number;
  remainingQty:   number;
  unitPriceSen: number;
  variants:       unknown;
  lineSuffix:     string | null;
  processingDate:   string | null;
  salesLocation:    string | null;
  lineDeliveryDate: string | null;
  remark?:          string | null;
  mainSupplierCode: string | null;
  mainSupplierName: string | null;
  soRef?: string | null;
  soCustomerSoNo?: string | null;
  projectCode?: string | null;
  projectName?: string | null;
};

export function useOutstandingSoItems() {
  return useQuery({
    queryKey: ['production-orders', 'outstanding-so-items'],
    queryFn: () => authedFetch<{ items: OutstandingSoItem[] }>(
      `/mfg-purchase-orders/outstanding-so-items`,
    ).then((r) => r.items),
    staleTime: 30_000,
    retry: false,
  });
}

export type OutstandingPoItem = {
  poItemId:       string;
  poId:           string;
  poDocNo:        string;
  itemCode:       string;
  supplierSku:    string | null;
  description:    string | null;
  itemGroup:      string;
  qty:            number;
  receivedQty:    number;
  remainingQty:   number;
  unitPriceSen: number;
  warehouseId:    string | null;
  variants:       unknown;
  deliveryDate:   string | null;
  supplierId:     string;
  supplierCode:   string;
  supplierName:   string;
  poDate:         string;
  expectedAt:     string | null;
  warehouseLocationId:   string | null;
  warehouseLocationCode: string | null;
  warehouseLocationName: string | null;
};

/**
 * `poIds` is REQUIRED, not optional, per CLAUDE.md's rule about a parameter that
 * decides something — it decides whether the server reads ONE Production Order or
 * every one in the company. An optional one defaults every forgetful caller to
 * the unscoped read, which is the LOOSER direction and is exactly the shape that
 * produced the owner's 2026-08-17 zero-row screen: the scope existed in the URL,
 * was never sent to the server, and was applied in the browser to an
 * already-truncated list. Pass `[]` for the open "From Production Order" picker.
 *
 * Returns the whole payload, `scope` included. That block is the WHY behind an
 * empty `items` and dropping it is how "your Production Order is a draft" became "every line
 * has been received" — see `lib/outstandingEmptyReason.ts`.
 */

export type OutstandingGrnItem = {
  grnItemId:       string;
  grnId:           string;
  grnDocNo:        string;
  receivedAt:      string;
  supplierId:      string;
  supplierCode:    string;
  supplierName:    string;
  purchaseOrderId: string | null;
  poDocNo:         string | null;
  itemCode:        string;
  description:     string | null;
  itemGroup:       string;
  qtyAccepted:     number;
  remaining:       number;
  unitPriceSen:  number;
  variants:        unknown;
  currency?:       string | null;
  exchangeRate?:   number | null;
};

export type OutstandingGrnItems = { items: OutstandingGrnItem[]; truncated: boolean };


/** PR — Multi-select PI-from-GRN creator (task #52). One PI per GRN (since
    purchase_invoices.grn_id is a single FK). Auto-posted (matches Commander
    preference: documents land in POSTED, not DRAFT). PI does NOT touch
    inventory (PI is AP-only — inventory landed at GRN time). */

/** PR — Phase 1: create Production Orders (one per supplier) from multi-selected SO
    items with partial qty. Increments po_qty_picked on success.
    PR #157 — expectedAt + purchaseLocationId now required (applied to every
    Production Order created from the batch).

    `idempotencyKey` is OPTIONAL and destructured OUT of the body — the
    rest-spread would otherwise post it as a Production Order field. fix/doc-idempotency
    (2026-07-17) left this hook bare on the reasoning that its only live caller
    was Mrp.tsx, a long-lived page with no bindable intent. That reasoning had a
    factual error under it and one real half:

    THE ERROR — this hook has TWO live callers, not one. ProductionOrderFromSo.tsx
    (routed at /scm/production-orders/from-so) is the "Transfer from Sales Order" / "Add Line
    Item" picker, and it is an ordinary route-level form: ONE post per mount, and
    it navigates to the Production Order on success. Its mount IS one intent, so a per-mount
    useIdempotencyKey() is correct there — the same shape as the other 17. That
    caller is the one that most needs a key: it does NOT send fromMrp, so its
    lines are capped by remaining, and a double-fire appends the SAME picked
    lines to the SAME Production Order twice whenever remaining >= 2x the pick. Missing it is
    the "a hook is not a call site" lesson repeating in the very PR that wrote it
    down.

    THE REAL HALF — Mrp.tsx genuinely has no per-MOUNT intent, and a per-mount
    key there really would make runs 2..N replay run 1 and silently raise NOTHING
    while reporting Production Orders created. But "no per-mount intent" is not "no intent":
    the MRP run (the committed pick selection, from first submit until the run
    LANDS) is a real, bindable object, and Mrp.tsx now binds to it. The key is
    minted per run and retired the moment ANY 2xx arrives — see the ref there for
    why retiring on landing is mandatory rather than the module's usual sin.

    fromMrp does NOT make a key unsafe, and it is why the MRP caller is the more
    dangerous of the two: reference-only converts bypass qty_exceeds_remaining,
    so a double-fire has NO server-side backstop and duplicate-orders the whole
    shortage from the supplier. `fromMrp` makes a PAYLOAD-derived key unsafe
    (identical picks twice are two legitimate Production Orders) — which is an argument against
    hashing the body, not against binding to the run. */
export function useCreatePosFromSoItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: {
      idempotencyKey?: string;
      picks: Array<{ soItemId: string; qty: number; supplierId?: string | null }>;
      expectedAt?: string;
      purchaseLocationId?: string;
      mode?: 'combined' | 'per-so';
      supplierByCode?: Record<string, string>;
      targetPoId?: string;
      /* Commander 2026-05-31 — converts raised from the MRP page are
         reference-only: bypass the qty_exceeds_remaining cap + tag Production Order lines
         from_mrp so they don't lock the source SO line (infinite-convert). */
      fromMrp?: boolean;
    }) =>
      authedFetch<{
        created?: Array<{ id: string; poNumber: string; supplierId: string; lineCount: number }>;
        total?: number;
        targetPoId?: string;
        poNumber?: string;
        added?: number;
      }>(
        `/production-orders/from-sos`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-orders'] });
      qc.invalidateQueries({ queryKey: ['production-orders', 'outstanding-so-items'], refetchType: 'all' });
      if (vars.targetPoId) qc.invalidateQueries({ queryKey: ['production-order-detail', vars.targetPoId] });
    },
  });
}

export function useConvertPoFromSo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ poId, soDocNo, itemIds }: { poId: string; soDocNo: string; itemIds?: string[] }) =>
      authedFetch<{ copied: number; skipped: number; sourceDocNo: string }>(
        `/production-orders/${poId}/convert-from-so`,
        { method: 'POST', body: JSON.stringify({ soDocNo, itemIds }) },
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-order-detail', vars.poId] });
      qc.invalidateQueries({ queryKey: ['production-orders'] });
    },
    onError: writeFailedAs('Sales order lines not copied into this Production Order'),
  });
}

/* `idempotencyKey` is OPTIONAL and is destructured OUT of the body — the
   rest-spread would otherwise post it as a Production Order field. Pass one per Production Order intent (see
   lib/idempotency.ts): the middleware replays the first response — the SAME
   poNumber — instead of committing the company to buy the goods twice. Omitting
   it is exactly today's behaviour (the middleware no-ops).

   This file had NO idempotency at all before 2026-07-17 (fix/doc-idempotency):
   unlike the DO/SI files there was not even a payment call site here to make the
   omission visible. A duplicate Production Order is an order placed with a real supplier. */
export function useCreateProductionOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: {
      idempotencyKey?: string;
      supplierId: string;
      currency?: Currency;
      poDate?: string;
      expectedAt?: string;
      supplierDeliveryDate2?: string;
      supplierDeliveryDate3?: string;
      supplierDeliveryDate4?: string;
      notes?: string;
      items?: NewPoItem[];
      purchaseLocationId?: string | null;
      asDraft?: boolean;
      productionTimeDays?: string;
      productionTimeHours?: string;
      planStart?: string;
      confirmOverConvert?: boolean;
    }) =>
      authedFetch<{ id: string; poNumber: string }>(`/production-orders`,
        idempotentInit(idempotencyKey, {
          method: 'POST',
          body: JSON.stringify(body),
        })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['production-orders'] }),
  });
}

export function useUpdateProductionOrderHeader() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: {
      id: string; poDate?: string; expectedAt?: string;
      currency?: Currency; notes?: string; supplierId?: string;
      supplierDeliveryDate2?: string | null;
      supplierDeliveryDate3?: string | null;
      supplierDeliveryDate4?: string | null;
      purchaseLocationId?: string | null;
      productionTimeDays?: string | number | null;
      productionTimeHours?: string | number | null;
      planStart?: string | null;
    }) => authedFetch<{ purchaseOrder: PoHeaderRow }>(`/production-orders/${id}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-order-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['production-orders'] });
    },
  });
}

export function useAddProductionOrderItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ poId, ...body }: NewPoItem & { poId: string }) =>
      authedFetch<{ item: PoItemRow }>(`/production-orders/${poId}/items`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-order-detail', vars.poId] });
      qc.invalidateQueries({ queryKey: ['production-orders'] });
    },
  });
}

export function useUpdateProductionOrderItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ poId, itemId, ...body }: Partial<NewPoItem> & { poId: string; itemId: string }) =>
      authedFetch<{ ok: true }>(`/production-orders/${poId}/items/${itemId}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-order-detail', vars.poId] });
      qc.invalidateQueries({ queryKey: ['production-orders'] });
    },
  });
}

export function useDeleteProductionOrderItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ poId, itemId }: { poId: string; itemId: string }) =>
      authedFetch<void>(`/production-orders/${poId}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['production-order-detail', vars.poId] });
      qc.invalidateQueries({ queryKey: ['production-orders'] });
    },
    onError: writeFailed,
  });
}

export type SoLineCandidate = {
  soItemId: string;
  soDocNo: string;
  debtorName: string | null;
  soStatus: string | null;
  qty: number;
  deliveryDate: string | null;
};
export function useSoLineCandidates(
  code: string | null,
  poId?: string | null,
  itemId?: string | null,
) {
  return useQuery({
    queryKey: ['po-so-line-candidates', code ?? '', poId ?? '', itemId ?? ''],
    queryFn: () => {
      const qs = new URLSearchParams({ code: code ?? '' });
      if (poId) qs.set('poId', poId);
      if (itemId) qs.set('itemId', itemId);
      return authedFetch<{ items: SoLineCandidate[] }>(
        `/mfg-purchase-orders/so-line-candidates?${qs.toString()}`,
      ).then((r) => r.items);
    },
    enabled: Boolean(code),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

const invalidateAllocationReads = (qc: ReturnType<typeof useQueryClient>, poId: string) => {
  qc.invalidateQueries({ queryKey: ['production-order-detail', poId] });
  qc.invalidateQueries({ queryKey: ['po-so-coverage'] });
  qc.invalidateQueries({ queryKey: ['production-orders'] });
};




export function useConfirmProductionOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ purchaseOrder: { id: string; status: PoStatus; submitted_at: string } }>(
        `/production-orders/${id}/confirm`,
        { method: 'PATCH' },
      ),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['production-orders'] });
      qc.invalidateQueries({ queryKey: ['production-order-detail', id] });
    },
    onError: writeFailed,
  });
}

export function useCancelProductionOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      authedFetch<{ purchaseOrder: { id: string; status: PoStatus; cancelled_at: string }; warning?: string }>(
        `/production-orders/${id}/cancel`,
        { method: 'PATCH', body: JSON.stringify({ reason }) },
      ),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: ['production-orders'] });
      qc.invalidateQueries({ queryKey: ['production-order-detail', id] });
    },
  });
}

export function useReopenProductionOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ purchaseOrder: { id: string; status: PoStatus; cancelled_at: string | null } }>(
        `/production-orders/${id}/reopen`,
        { method: 'PATCH' },
      ),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['production-orders'] });
      qc.invalidateQueries({ queryKey: ['production-order-detail', id] });
    },
  });
}

export function useProductionRevisions(id: string) {
  return useQuery({
    queryKey: ['production-order-revisions', id],
    queryFn: () => authedFetch<{ revisions: never[] }>(`/production-orders/${id}/revisions`),
  });
}

export async function fetchProductionExportRows<T extends { id: string }>(
  f: PoListFilterParams,
  _need: { exportKeys: string[]; filterKeys: string[] },
): Promise<T[]> {
  const body = await authedFetch<{ purchaseOrders?: T[]; truncated: boolean }>(`/production-orders/export/rows?${poListParams(f).toString()}`);
  if (body.truncated) throw new Error('Too many production orders to export at once. Narrow the list first.');
  return body.purchaseOrders ?? [];
}

export type MaterialRow = {
  id: string; item_code: string; description: string | null; uom: string | null; qty_needed: number | string;
  processing_date: string | null; delivery_date: string | null; notes: string | null;
  qty_issued: number; qty_returned: number; qty_issued_short: number; added_how: 'LISTED' | 'REQUESTED'; from_composition: boolean;
};
export type MaterialStatus = {
  state: 'received' | 'stock' | 'po' | 'short'; received: number; onOrder: number; shortQty: number | null;
  poNumber: string | null; poId: string | null; eta: string | null;
  issued: number; warehouse: string | null; arriving: boolean;
};
export type ProductionProgress = {
  bucket: string; overdue: boolean; label: string; statusLabel: string; planDays: string[]; dayNo: number | null; daysLeft: number | null; pct: number;
};
export type ProductionWorker = { id: string; person_key: string; name: string; trade: string | null; how: 'ASSIGNED' | 'STARTED' };
export type OrderChange = { source: string; text: string; at: string; href: string | null };
export type ProductionProject = { id: number; code: string | null; name: string | null; state: string | null; building: string | null; unit_no: string | null };
export type ProductionDetail = {
  purchaseOrder: PoHeaderRow; items: PoItemRow[]; linkedSo: Record<string, unknown> | null; project: ProductionProject | null;
  progress: ProductionProgress; workers: ProductionWorker[]; changes: OrderChange[]; holidays: string[];
  completion: { grn: { id: string; grn_number: string } | null; deliveryOrder: { id: string; do_number: string } | null };
};
const materialKeys = (id: string) => [['production-order-materials', id], ['production-order-material-status', id]];
const refreshOrder = (qc: ReturnType<typeof useQueryClient>, id: string) => {
  for (const k of materialKeys(id)) void qc.invalidateQueries({ queryKey: k });
  void qc.invalidateQueries({ queryKey: ['production-order-detail', id] });
  void qc.invalidateQueries({ queryKey: ['production-orders'] });
  void qc.invalidateQueries({ queryKey: ['production-orders-paged'] });
  void qc.invalidateQueries({ queryKey: ['inventory'] });
};
export function refreshAfterComplete(qc: ReturnType<typeof useQueryClient>, id: string): void {
  refreshOrder(qc, id);
  for (const k of ['grns', 'grn-detail', 'mfg-delivery-orders', 'mfg-delivery-order-detail', 'mfg-sales-orders',
    'mfg-sales-order-detail', 'renovation-doc-trail', 'so-line-status']) {
    void qc.invalidateQueries({ queryKey: [k] });
  }
}
const orderPost = <T,>(path: string, method = 'POST') => (body: unknown) =>
  authedFetch<T>(`/production-orders/${path}`, { method, body: JSON.stringify(body) });

export function useStartProduction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => orderPost<{ ok: true; alreadyStarted?: boolean; shortLines?: number }>(`${id}/start`)({}),
    onSettled: () => refreshOrder(qc, id),
  });
}
export function useRequestMore(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: { itemCode: string; qty: number; neededBy: string | null; key?: string }) =>
      authedFetch<{ ok: true; short: boolean }>(`/production-orders/${id}/request-more`, idempotentInit(key, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => refreshOrder(qc, id),
  });
}
export function useReturnStock(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lines: Array<{ materialId: string; qty: number; warehouseId: string }>) => orderPost<{ ok: true; moved: number }>(`${id}/return-stock`)({ lines }),
    onSettled: () => refreshOrder(qc, id),
  });
}
export function useProductionWorkers(enabled: boolean) {
  return useQuery({
    queryKey: ['production-workers'],
    enabled,
    queryFn: () => authedFetch<{ workers: Array<{ id: string; name: string; trade: string | null }> }>(`/production-orders/workers`).then((r) => r.workers),
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
}
export function useAssignWorkers(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workerIds: string[]) => orderPost<{ ok: true }>(`${id}/workers`, 'PUT')({ workerIds }),
    onSuccess: () => refreshOrder(qc, id),
  });
}
export function useSetProductionTime(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (hours: number | null) => orderPost<{ ok: true }>(`${id}/production-time`, 'PATCH')({ hours }),
    onSuccess: () => refreshOrder(qc, id),
  });
}
export async function completeProductionOrder(id: string, onStep?: (label: string) => void): Promise<void> {
  for (const [step, label] of [['grn', 'Receiving…'], ['do', 'Raising delivery…'], ['deliver', 'Delivering…']] as const) {
    onStep?.(label);
    await authedFetch(`/production-orders/${id}/complete`, { method: 'POST', body: JSON.stringify({ step }) });
  }
}

export function useProductionMaterials(id: string) {
  return useQuery({
    queryKey: ['production-order-materials', id],
    queryFn: () => authedFetch<{ materials: MaterialRow[] }>(`/production-orders/${id}/materials`).then((r) => r.materials),
    retry: retryUnlessClientError,
  });
}
export function useMaterialStatus(id: string) {
  return useQuery({
    queryKey: ['production-order-material-status', id],
    queryFn: () => authedFetch<{ statuses: Record<string, MaterialStatus> }>(`/production-orders/${id}/material-status`).then((r) => r.statuses),
    retry: retryUnlessClientError,
  });
}
export type RawSkuSupplier = { code: string; name: string | null; sku?: string | null };
export type RawSkuRow = { code: string; name: string | null; uom: string | null; suppliers: RawSkuSupplier[] };
export type RawSkuPage = { skus: RawSkuRow[]; total: number; more: boolean };
export function useRawSkus(enabled: boolean, searchTerm = '') {
  const term = searchTerm.trim();
  return useQuery({
    queryKey: ['production-raw-skus', term],
    enabled,
    queryFn: () => authedFetch<RawSkuPage>(`/production-orders/raw-skus?${new URLSearchParams(term ? { q: term } : {})}`),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
}
export function useRawSkusByCode(codes: readonly string[]) {
  const wanted = [...new Set(codes)].sort();
  return useQuery({
    queryKey: ['production-raw-skus', 'codes', wanted.join('|')],
    enabled: wanted.length > 0,
    queryFn: () => authedFetch<RawSkuPage>(`/production-orders/raw-skus?${new URLSearchParams(wanted.map((code) => ['codes', code]))}`).then((page) => page.skus),
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
}
export function useAddProductionMaterial(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { itemCode: string; qtyNeeded: number; processingDate: string | null; deliveryDate: string | null; notes?: string | null }) =>
      authedFetch<{ id: string }>(`/production-orders/${id}/materials`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { for (const k of materialKeys(id)) void qc.invalidateQueries({ queryKey: k }); },
  });
}
export function useUpdateProductionMaterial(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id: materialId, ...body }: { id: string; qtyNeeded?: number; processingDate?: string | null; deliveryDate?: string | null; notes?: string | null }) =>
      authedFetch(`/production-orders/${id}/materials/${materialId}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => { for (const k of materialKeys(id)) void qc.invalidateQueries({ queryKey: k }); },
  });
}
export function useDeleteProductionMaterial(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (materialId: string) => authedFetch(`/production-orders/${id}/materials/${materialId}`, { method: 'DELETE' }),
    onSuccess: () => { for (const k of materialKeys(id)) void qc.invalidateQueries({ queryKey: k }); },
  });
}
export type CompositionRow = { id: string; sku_code: string; sku_name: string | null; material_code: string; material_name: string | null; uom: string | null; qty: number; notes: string | null };
const COMPOSITION_KEY = ['sku-composition'];
export function useSkuCompositions() {
  return useQuery({
    queryKey: COMPOSITION_KEY,
    queryFn: () => authedFetch<{ rows: CompositionRow[] }>(`/production-orders/sku-composition`).then((r) => r.rows),
    retry: retryUnlessClientError,
  });
}
export function useCompositionSkus() {
  return useQuery({
    queryKey: ['sku-composition-skus'],
    queryFn: () => authedFetch<{ skus: Array<{ code: string; name: string | null; uom: string | null }> }>(`/production-orders/sku-composition/skus`).then((r) => r.skus),
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
}
export function useAddComposition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { skuCode: string; materialCode: string; qty: number; notes?: string | null }) =>
      authedFetch<{ id: string }>(`/production-orders/sku-composition`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: COMPOSITION_KEY }); },
  });
}
export function useUpdateComposition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; qty?: number; notes?: string | null }) =>
      authedFetch(`/production-orders/sku-composition/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: COMPOSITION_KEY }); },
  });
}
export function useDeleteComposition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch(`/production-orders/sku-composition/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: COMPOSITION_KEY }); },
  });
}
export type ProductionTimeEntry = {
  id: string; person_key: string; name: string; started_at: string; stopped_at: string | null; notes: string | null;
  how: 'TIMER' | 'MANUAL'; minutes: number; created_by_name: string | null; updated_by_name: string | null;
};
export type ProductionHoursPerson = { personKey: string; name: string; minutes: number; running: boolean; entries: number };
export type ProductionHours = {
  budgetHours: number | null;
  summary: { actualMinutes: number; budgetMinutes: number | null; varianceMinutes: number | null; overBudget: boolean; running: number; people: ProductionHoursPerson[] };
  entries: ProductionTimeEntry[];
  me: string;
  canTime: boolean;
  canEnter: boolean;
  canSupervise: boolean;
};
export const hoursOf = (minutes: number): number => Math.round(minutes / 6) / 10;

export function useProductionHours(id: string, enabled = true) {
  return useQuery({
    queryKey: ['production-order-hours', id],
    enabled: enabled && !!id,
    queryFn: () => authedFetch<ProductionHours>(`/production-orders/${id}/hours`),
    refetchInterval: 60_000,
    retry: retryUnlessClientError,
  });
}
export type HoursAction =
  | { kind: 'start' | 'stop'; personKey?: string }
  | { kind: 'add'; personKey?: string; startedAt: string; stoppedAt: string; notes?: string }
  | { kind: 'edit'; entryId: string; startedAt?: string; stoppedAt?: string; notes?: string }
  | { kind: 'delete'; entryId: string };
export function useProductionHoursAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: HoursAction) => {
      switch (a.kind) {
        case 'start': case 'stop': return orderPost<{ ok: true }>(`${id}/hours/${a.kind}`)({ personKey: a.personKey });
        case 'add': return orderPost<{ ok: true }>(`${id}/hours`)({ personKey: a.personKey, startedAt: a.startedAt, stoppedAt: a.stoppedAt, notes: a.notes });
        case 'edit': return orderPost<{ ok: true }>(`${id}/hours/${a.entryId}`, 'PATCH')({ startedAt: a.startedAt, stoppedAt: a.stoppedAt, notes: a.notes });
        case 'delete': return authedFetch<{ ok: true }>(`/production-orders/${id}/hours/${a.entryId}`, { method: 'DELETE' });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['production-order-hours', id] });
      void qc.invalidateQueries({ queryKey: ['production-orders'] });
      void qc.invalidateQueries({ queryKey: ['production-orders-paged'] });
    },
  });
}

export const createMaterialPos = ({ idempotencyKey, ...body }: {
  idempotencyKey?: string; picks: Array<{ materialId: string; qty: number; supplierId: string | null }>; mode: 'combined' | 'per-so'; expectedAt?: string; asDraft?: boolean;
}) => authedFetch<{ total: number; created: Array<{ id: string; poNumber: string }>; alreadyOrdered?: boolean }>(
  `/production-orders/material-pos`, idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }));

export type MaterialToOrder = {
  materialId: string; productionOrderId: string; productionOrderNo: string;
  projectId: number | null; projectCode: string | null; projectName: string | null; soDocNos: string[];
  itemCode: string; description: string | null; uom: string | null;
  qtyNeeded: number; qtyOrdered: number; qtyToOrder: number;
  processingDate: string | null; deliveryDate: string | null;
  mainSupplierId: string | null; mainSupplierCode: string | null; mainSupplierName: string | null;
  warehouseCode: string | null;
};
export const MATERIALS_TO_ORDER_KEY = ['production-orders', 'materials-to-order'] as const;
export function useMaterialsToOrder() {
  return useQuery({
    queryKey: MATERIALS_TO_ORDER_KEY,
    queryFn: () => authedFetch<{ rows: MaterialToOrder[] }>('/production-orders/materials-to-order').then((r) => r.rows),
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}
