import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { writeFailed, writeFailedAs, reportInBandFailure } from './mutation-error';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';

export type InventoryBalance = {
  warehouse_id: string;
  item_code: string;
  variant_key?: string;
  product_name: string | null;
  qty: number;
  last_movement_at: string | null;
  warehouse_code?: string;
  warehouse_name?: string;
  category?: string;
  size_label?: string | null;
  value_sen?: number;
  main_supplier_code?: string | null;
  main_supplier_name?: string | null;
};

export type InventoryMovement = {
  id: string;
  movement_type: 'IN' | 'OUT' | 'ADJUSTMENT' | 'TRANSFER';
  warehouse_id: string;
  item_code: string;
  product_name: string | null;
  qty: number;
  unit_cost_sen?: number;
  total_cost_sen?: number;
  source_doc_type: string | null;
  source_doc_id: string | null;
  source_doc_no: string | null;
  reason_code: string | null;
  notes: string | null;
  performed_by: string | null;
  created_at: string;
};

type InventoryBalancesResponse = { balances: InventoryBalance[] };

export function useInventoryBalances(opts?: {
  warehouseId?: string;
  search?: string;
  category?: string;
  showAll?: boolean;
}) {
  return useQuery({
    queryKey: ['inventory', 'balances', opts ?? {}],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.warehouseId) params.set('warehouseId', opts.warehouseId);
      if (opts?.search) params.set('search', opts.search);
      if (opts?.category && opts.category !== 'all') params.set('category', opts.category);
      if (opts?.showAll) params.set('showAll', 'true');
      return authedFetch<{ balances: InventoryBalance[]; warehouses: unknown[] }>(
        `/inventory${params.toString() ? `?${params.toString()}` : ''}`,
      );
    },
    placeholderData: (prev) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export function useInventoryProductBreakdown(itemCode: string | null) {
  return useQuery({
    queryKey: ['inventory', 'breakdown', itemCode],
    queryFn: () =>
      authedFetch<InventoryBalancesResponse>(
        `/inventory/breakdown/${encodeURIComponent(itemCode ?? '')}`,
      ),
    enabled: Boolean(itemCode),
    staleTime: 30_000,
  });
}

export function useInventoryMovements(opts?: {
  warehouseId?: string;
  itemCode?: string;
  docType?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  return useQuery({
    queryKey: ['inventory', 'movements', opts ?? {}],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.warehouseId) params.set('warehouseId', opts.warehouseId);
      if (opts?.itemCode) params.set('itemCode', opts.itemCode);
      if (opts?.docType) params.set('docType', opts.docType);
      if (opts?.dateFrom) params.set('dateFrom', opts.dateFrom);
      if (opts?.dateTo) params.set('dateTo', opts.dateTo);
      return authedFetch<{ movements: InventoryMovement[] }>(
        `/inventory/movements${params.toString() ? `?${params.toString()}` : ''}`,
      ).then((r) => r.movements);
    },
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export type StockAdjustmentLine = {
  id: string;
  line_no: number;
  item_code: string;
  product_name: string | null;
  item_group: string | null;
  variants: Record<string, unknown> | null;
  description2: string | null;
  variant_key: string;
  batch_no: string | null;
  qty: number;
  reason_code: string | null;
  notes: string | null;
  /** The cost a found line was entered at; only for a caller who sees cost. */
  unit_cost_sen?: number | null;
};

export type StockAdjustmentDoc = {
  id: string;
  adjustment_no: string;
  warehouse_id: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  lines: StockAdjustmentLine[];
};

export type StockAdjustmentLineInput = {
  itemCode: string;
  productName?: string;
  qty: number;
  reasonCode: string;
  notes?: string;
  itemGroup?: string | null;
  variants?: Record<string, unknown> | null;
  batchNo?: string | null;
  variantKey?: string | null;
  unitCostSen?: number;
};

export function useStockAdjustments(opts?: { warehouseId?: string; dateFrom?: string; dateTo?: string }) {
  return useQuery({
    queryKey: ['inventory', 'adjustments', opts ?? {}],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.warehouseId) params.set('warehouseId', opts.warehouseId);
      if (opts?.dateFrom) params.set('dateFrom', opts.dateFrom);
      if (opts?.dateTo) params.set('dateTo', opts.dateTo);
      return authedFetch<{ adjustments: StockAdjustmentDoc[] }>(
        `/inventory/adjustments${params.toString() ? `?${params.toString()}` : ''}`,
      ).then((r) => r.adjustments);
    },
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export function useStockAdjustmentDoc(id: string | null) {
  return useQuery({
    queryKey: ['inventory', 'adjustments', 'one', id],
    queryFn: () => authedFetch<{ adjustment: StockAdjustmentDoc }>(`/inventory/adjustments/${id}`).then((r) => r.adjustment),
    enabled: Boolean(id),
    retry: retryUnlessClientError,
  });
}

export function useStockAdjustment() {
  const qc = useQueryClient();
  return useMutation({
    /* `idempotencyKey` rides as a header, not in the body (lib/idempotency.ts):
       one key per form mount, so a double click replays the first answer
       instead of raising a second document and moving the stock twice. */
    mutationFn: ({ idempotencyKey, ...body }: { warehouseId: string; notes?: string; lines: StockAdjustmentLineInput[]; idempotencyKey?: string }) =>
      authedFetch<{ id: string; adjustmentNo: string }>(`/inventory/adjustments`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpdateStockAdjustment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { notes?: string | null; lines?: StockAdjustmentLineInput[]; expectedUpdatedAt: string }) =>
      authedFetch<{ adjustment: Omit<StockAdjustmentDoc, 'lines'>; movedBuckets: number }>(`/inventory/adjustments/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function isStaleAdjustmentError(err: unknown): boolean {
  const e = err as { status?: number; body?: string } | null;
  return e?.status === 409 && typeof e.body === 'string' && e.body.includes('"stale_document"');
}

export type InventoryBucket = {
  warehouse_id: string;
  variant_key: string;
  batch_no: string | null;
  product_name: string | null;
  qty: number;
};

export function useInventoryBuckets(itemCode: string | null, warehouseId: string | null) {
  return useQuery({
    queryKey: ['inventory', 'buckets', itemCode, warehouseId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (warehouseId) params.set('warehouseId', warehouseId);
      return authedFetch<{ buckets: InventoryBucket[] }>(
        `/inventory/buckets/${encodeURIComponent(itemCode ?? '')}${params.toString() ? `?${params.toString()}` : ''}`,
      ).then((r) => r.buckets);
    },
    enabled: Boolean(itemCode && warehouseId),
    staleTime: 15_000,
    retry: retryUnlessClientError,
  });
}

export type StockTransferStatus = 'POSTED' | 'CANCELLED';

export type StockTransferWarehouse = {
  id: string;
  code: string;
  name: string;
};

export type StockTransferRow = {
  id: string;
  transfer_no: string;
  status: StockTransferStatus;
  from_warehouse_id: string;
  to_warehouse_id: string;
  transfer_date: string;
  notes: string | null;
  posted_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  created_by: string | null;
  line_count?: number;
  from_warehouse?: StockTransferWarehouse | null;
  to_warehouse?: StockTransferWarehouse | null;
};

export type StockTransferLine = {
  id: string;
  stock_transfer_id: string;
  item_code: string;
  product_name: string | null;
  variant_key: string | null;
  qty: number;
  notes: string | null;
  created_at: string;
};

export type StockTransferDetail = {
  transfer: StockTransferRow;
  lines: StockTransferLine[];
  stockNotBack?: boolean;
};

export type StockTransferListFilters = {
  status?: StockTransferStatus;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export function useStockTransfers(opts?: StockTransferListFilters) {
  return useQuery({
    queryKey: ['stock-transfers', opts ?? {}],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.status)          params.set('status', opts.status);
      if (opts?.fromWarehouseId) params.set('fromWarehouseId', opts.fromWarehouseId);
      if (opts?.toWarehouseId)   params.set('toWarehouseId',   opts.toWarehouseId);
      if (opts?.dateFrom)        params.set('dateFrom', opts.dateFrom);
      if (opts?.dateTo)          params.set('dateTo',   opts.dateTo);
      return authedFetch<{ transfers: StockTransferRow[] }>(
        `/stock-transfers${params.toString() ? `?${params.toString()}` : ''}`,
      ).then((r) => r.transfers);
    },
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export const STOCK_TRANSFER_REF: DocRefSpec<StockTransferDetail> = {
  detailKey: (recordId) => ['stock-transfers', recordId],
  refKey: (docNumber) => ['stock-transfer-ref', docNumber],
  fetchDetail: (ref) => authedFetch<StockTransferDetail>(`/stock-transfers/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.transfer.id),
  docNumberOf: (detail) => detail.transfer.transfer_no,
  pagePath: (ref) => `/scm/stock-transfers/${encodeURIComponent(ref)}`,
};
export const useStockTransferDetail = (ref: string | null) => useDocByRef(STOCK_TRANSFER_REF, ref);

export type StockTransferItemInput = {
  itemCode: string;
  productName?: string;
  variantKey?: string;
  qty: number;
  notes?: string;
};

export type CreateStockTransferInput = {
  fromWarehouseId: string;
  toWarehouseId: string;
  transferDate?: string;
  notes?: string;
  items: StockTransferItemInput[];
};

/* `idempotencyKey` is OPTIONAL and is destructured OUT of the body — the
   rest-spread would otherwise post it as a transfer field. Pass one per transfer
   intent (see lib/idempotency.ts): the middleware replays the first response —
   the SAME transferNo — instead of moving the stock twice. Omitting it is
   exactly today's behaviour (the middleware no-ops).

   NOT on fix/so-idempotency's list (that list walked the sales/purchase document
   chain and stopped there), but the note below is the argument for it: DRAFT was
   dropped in mig 0078, so the row is inserted POSTED and the create MOVES STOCK
   inline. A duplicate is phantom on-hand in two warehouses at once — invisible
   until a stock count, which is the owner's complaint verbatim. */
export function useCreateStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: CreateStockTransferInput & { idempotencyKey?: string }) =>
      authedFetch<{ id: string; transferNo: string }>(`/stock-transfers`,
        idempotentInit(idempotencyKey, {
          method: 'POST', body: JSON.stringify(body),
        })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-transfers'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export type UpdateStockTransferNotesInput = {
  id: string;
  notes?: string | null;
  items?: StockTransferItemInput[];
};

export function useUpdateStockTransferNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateStockTransferNotesInput) =>
      authedFetch<{ transfer: StockTransferRow }>(`/stock-transfers/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['stock-transfers'] });
      qc.invalidateQueries({ queryKey: ['stock-transfers', vars.id] });
    },
    onError: writeFailed,
  });
}

export function usePostStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ transfer: StockTransferRow; movementErrors?: string[] }>(
        `/stock-transfers/${id}/post`, { method: 'PATCH', body: '{}' },
      ),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['stock-transfers'] });
      qc.invalidateQueries({ queryKey: ['stock-transfers', id] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: writeFailedAs('Stock transfer not posted'),
  });
}

export function useCancelStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ transfer: StockTransferRow; reversalErrors?: string[] }>(`/stock-transfers/${id}/cancel`, {
        method: 'PATCH', body: '{}',
      }),
    onSuccess: (data, id) => {
      reportInBandFailure('Transfer cancelled, but the stock was not moved back', data);
      qc.invalidateQueries({ queryKey: ['stock-transfers'] });
      qc.invalidateQueries({ queryKey: ['stock-transfers', id] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useDeleteStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ ok: true }>(`/stock-transfers/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock-transfers'] }),
    onError: writeFailedAs('Stock transfer not deleted'),
  });
}

export type StockTakeStatus = 'OPEN' | 'POSTED' | 'CANCELLED';
export type StockTakeScopeType = 'ALL' | 'CATEGORY' | 'CODE_PREFIX' | 'NONZERO';

export type StockTakeWarehouse = {
  id: string;
  code: string;
  name: string;
};

export type StockTakeRow = {
  id: string;
  take_no: string;
  status: StockTakeStatus;
  warehouse_id: string;
  scope_type: StockTakeScopeType;
  scope_value: string | null;
  take_date: string;
  notes: string | null;
  posted_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  created_by: string | null;
  assignee_staff_id?: string | null;
  assignee_staff_ids?: string[] | null;
  nonzero_only?: boolean;
  blind?: boolean;
  line_count?: number;
  variance_total?: number | null;
  warehouse?: StockTakeWarehouse | null;
};

export type StockTakeLine = {
  id: string;
  stock_take_id: string;
  item_code: string;
  product_name: string | null;
  variant_key: string;
  variant_label: string | null;
  system_qty: number | null;
  counted_qty: number | null;
  variance: number | null;
  notes: string | null;
  created_at: string;
  counted_by?: string | null;
  counted_at?: string | null;
  added_on_count?: boolean;
  rack_id?: string | null;
  est_unit_cost_sen?: number | null;
};

/* Server-decided viewer facts (one shared logic layer — the frontend must not
   re-derive permissions): is this caller the assignee, may they supervise, and
   is the blind stripping active on THIS response's lines. */
export type StockTakeViewer = {
  isAssignee: boolean;
  canSupervise: boolean;
  blindActive: boolean;
};

export type StockTakeDetail = {
  take: StockTakeRow;
  lines: StockTakeLine[];
  viewer?: StockTakeViewer;
};

export type StockTakeListFilters = {
  status?: StockTakeStatus;
  warehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export function useStockTakes(opts?: StockTakeListFilters) {
  return useQuery({
    queryKey: ['stock-takes', opts ?? {}],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.status)      params.set('status', opts.status);
      if (opts?.warehouseId) params.set('warehouseId', opts.warehouseId);
      if (opts?.dateFrom)    params.set('dateFrom', opts.dateFrom);
      if (opts?.dateTo)      params.set('dateTo',   opts.dateTo);
      return authedFetch<{ takes: StockTakeRow[] }>(
        `/stock-takes${params.toString() ? `?${params.toString()}` : ''}`,
      ).then((r) => r.takes);
    },
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export const STOCK_TAKE_REF: DocRefSpec<StockTakeDetail> = {
  detailKey: (recordId) => ['stock-takes', recordId],
  refKey: (docNumber) => ['stock-take-ref', docNumber],
  fetchDetail: (ref) => authedFetch<StockTakeDetail>(`/stock-takes/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.take.id),
  docNumberOf: (detail) => detail.take.take_no,
  pagePath: (ref) => `/scm/stock-takes/${encodeURIComponent(ref)}`,
};
export const useStockTakeDetail = (ref: string | null) => useDocByRef(STOCK_TAKE_REF, ref);

export type CreateStockTakeInput = {
  warehouseId: string;
  assigneeStaffIds: string[];
  nonzeroOnly?: boolean;
  takeDate?: string;
  scopeType: StockTakeScopeType;
  scopeValue?: string | null;
  notes?: string;
  blind?: boolean;
};

/* `idempotencyKey` is OPTIONAL and is destructured OUT of the body — the
   rest-spread would otherwise post it as a take field. Pass one per take intent
   (see lib/idempotency.ts): the middleware replays the first response — the SAME
   takeNo — instead of raising the count twice. Omitting it is exactly today's
   behaviour (the middleware no-ops). */
export function useCreateStockTake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: CreateStockTakeInput & { idempotencyKey?: string }) =>
      authedFetch<{ id: string; takeNo: string; lineCount: number }>(`/stock-takes`,
        idempotentInit(idempotencyKey, {
          method: 'POST', body: JSON.stringify(body),
        })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-takes'] });
    },
  });
}

export type StockTakeLineUpdate = {
  id: string;
  countedQty?: number | null;
  notes?: string | null;
  rackId?: string | null;
};

export function useUpdateStockTakeLines() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, lines }: { id: string; lines: StockTakeLineUpdate[] }) =>
      authedFetch<{ ok: true; updated: number }>(
        `/stock-takes/${id}/lines`,
        { method: 'PATCH', body: JSON.stringify({ lines }) },
      ),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['stock-takes'] });
      qc.invalidateQueries({ queryKey: ['stock-takes', vars.id] });
    },
  });
}

export function usePostStockTake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{
        take: StockTakeRow;
        movementsWritten: number;
        movementErrors?: string[];
        racksMoved?: number;
        racksSkipped?: string[];
        rackError?: string;
      }>(`/stock-takes/${id}/post`, { method: 'PATCH', body: '{}' }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['stock-takes'] });
      qc.invalidateQueries({ queryKey: ['stock-takes', id] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useReverseStockTake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{
        take: StockTakeRow;
        movementsReversed: number;
        movementErrors?: string[];
      }>(`/stock-takes/${id}/reverse`, { method: 'PATCH', body: '{}' }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['stock-takes'] });
      qc.invalidateQueries({ queryKey: ['stock-takes', id] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCancelStockTake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ take: StockTakeRow }>(`/stock-takes/${id}/cancel`, {
        method: 'PATCH', body: '{}',
      }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['stock-takes'] });
      qc.invalidateQueries({ queryKey: ['stock-takes', id] });
    },
  });
}

export function useDeleteStockTake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ ok: true }>(`/stock-takes/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock-takes'] }),
  });
}

export const stockTakeAssignees = (t: Pick<StockTakeRow, 'assignee_staff_id' | 'assignee_staff_ids'>): string[] =>
  t.assignee_staff_ids && t.assignee_staff_ids.length > 0
    ? t.assignee_staff_ids
    : t.assignee_staff_id ? [t.assignee_staff_id] : [];

export function useUpdateStockTakeHeader() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; assigneeStaffIds?: string[]; notes?: string | null }) =>
      authedFetch<{ take: StockTakeRow }>(`/stock-takes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['stock-takes'] });
      void qc.invalidateQueries({ queryKey: ['stock-takes', vars.id] });
    },
  });
}

export type StockTakeBucketOption = { variantKey: string; variantLabel: string | null; qtyHere: number };

export function useStockTakeBucketOptions(takeId: string | null, itemCode: string) {
  const code = itemCode.trim();
  return useQuery({
    queryKey: ['stock-takes', takeId, 'bucket-options', code],
    queryFn: () => authedFetch<{ options: StockTakeBucketOption[] }>(
      `/stock-takes/${encodeURIComponent(takeId ?? '')}/bucket-options?itemCode=${encodeURIComponent(code)}`,
    ).then((r) => r.options),
    enabled: Boolean(takeId && code),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

export function useAddStockTakeLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; itemCode: string; variantKey: string; countedQty: number }) =>
      authedFetch<{ line: StockTakeLine }>(`/stock-takes/${id}/lines`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['stock-takes', vars.id] });
    },
  });
}

export function useStockTakeRacks(takeId: string | null) {
  return useQuery({
    queryKey: ['stock-takes', takeId, 'racks'],
    queryFn: () => authedFetch<{ racks: Array<{ id: string; rack: string; zone: string | null }> }>(
      `/stock-takes/${encodeURIComponent(takeId ?? '')}/racks`,
    ).then((r) => r.racks),
    enabled: Boolean(takeId),
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
}

export type SheetProposal = {
  lineId: string; no: number | null; itemCode: string; variantLabel: string | null;
  counted: number | null; rackText: string | null; rackId: string | null; unclear: boolean;
};
export type SheetUnmatched = {
  no: number | null; itemCode: string | null; counted: number | null; rackText: string | null;
  reason: 'not_on_sheet' | 'ambiguous_code' | 'duplicate_row' | 'no_code';
};
export type SheetRead = {
  takeNoRead: string | null; takeNoMatches: boolean | null;
  proposals: SheetProposal[]; unmatched: SheetUnmatched[];
};

export const readStockTakeSheet = (takeId: string, file: { name: string; mime: string; dataBase64: string }) =>
  authedFetch<SheetRead>(`/stock-takes/${encodeURIComponent(takeId)}/read-sheet`, {
    method: 'POST', body: JSON.stringify({ files: [file] }),
  });
