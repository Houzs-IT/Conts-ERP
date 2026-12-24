import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailed, writeFailedAs } from './mutation-error';

export type MrpAllocSource = 'stock' | 'po' | 'shortage';

export type MrpLine = {
  soItemId: string;
  productionMaterialId?: string;
  productionOrderId?: string;
  soDocNo: string;
  lineNo?: number | null;
  createdAt?: string | null;
  debtorName: string | null;
  projectId?: number | null;
  projectCode?: string | null;
  projectName?: string | null;
  customerState: string | null;
  soDate: string | null;
  deliveryDate: string | null;
  processingDate: string | null;
  orderByDate: string | null;
  qty: number;
  source: MrpAllocSource;
  poNumber: string | null;
  poEta: string | null;
  shortageQty: number;
  plannedSupplier?: { supplierId: string; code: string; name: string } | null;
  poSupplierId: string | null;
  poSupplierName: string | null;
};

export type MrpSku = {
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  itemCode: string;
  variantKey: string;
  stockWhere?: Array<{ code: string; qty: number }>;
  variantLabel: string | null;
  description: string | null;
  category: string | null;
  qtyNeeded: number;
  stock: number;
  poOutstanding: number;
  shortage: number;
  mainSupplierCode: string | null;
  mainSupplierName: string | null;
  suppliers: Array<{ supplierId: string; code: string; name: string; isMain: boolean }>;
  lines: MrpLine[];
};

export type MrpWarehouse = { id: string; code: string; name: string };

export type SofaSet = {
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  soItemId: string;
  soDocNo: string;
  lineNo: number | null;
  createdAt: string | null;
  debtorName: string | null;
  projectId?: number | null;
  projectCode?: string | null;
  projectName?: string | null;
  customerState: string | null;
  soDate: string | null;
  deliveryDate: string | null;
  processingDate: string | null;
  orderByDate: string | null;
  itemCode: string;
  description: string | null;
  variantLabel: string | null;
  modules: string[];
  colour: string | null;
  qty: number;
  orderedQty: number;
  shortageQty: number;
  plannedSupplier?: { supplierId: string; code: string; name: string } | null;
  poNumber: string | null;
  poEta: string | null;
  poSupplierId: string | null;
  poSupplierName: string | null;
  suppliers: Array<{ supplierId: string; code: string; name: string; isMain: boolean }>;
};

export type MrpResponse = {
  asOf: string;
  categories: string[];
  warehouses: MrpWarehouse[];
  skus: MrpSku[];
  sofaSets: SofaSet[];
  undated?: {
    lines: number;
    shortageUnits: number;
    sofaSets: number;
    sofaShortageUnits: number;
    hidden: boolean;
  };
  totals: {
    skuCount: number;
    shortageSkuCount: number;
    shortageUnits: number;
    sofaSetCount: number;
    sofaSetShortageCount: number;
  };
  computedAt?: string;
  stored?: boolean;
};

export function useMrp(params: { category: string | null; warehouseId: string; includeUndated?: boolean }) {
  const { category, warehouseId, includeUndated } = params;
  const wantUndated = includeUndated ?? false;
  return useQuery({
    queryKey: ['mrp', category ?? 'all', warehouseId, wantUndated],
    queryFn: () => {
      const q = new URLSearchParams();
      if (category && category !== 'all') q.set('category', category);
      if (warehouseId && warehouseId !== 'all') q.set('warehouseId', warehouseId);
      q.set('includeUndated', wantUndated ? 'true' : 'false');
      const qs = q.toString();
      return authedFetch<MrpResponse>(`/mrp${qs ? `?${qs}` : ''}`);
    },
    staleTime: 30_000,
  });
}

export function useRegenerateMrp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authedFetch<MrpResponse>(`/mrp/regenerate`, { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['mrp'] }); },
    onError: writeFailedAs('Could not regenerate the MRP plan'),
  });
}

export type LeadCategory = 'sofa' | 'bedframe' | 'mattress' | 'accessory' | 'service';
export type CategoryLeadTimes = Record<LeadCategory, number>;
export const LEAD_CATEGORIES: LeadCategory[] = ['sofa', 'bedframe', 'mattress', 'accessory', 'service'];

export const GLOBAL_LEAD_KEY = 'null';
export type WarehouseLeadTimes = Record<string, CategoryLeadTimes>;

export function useCategoryLeadTimes() {
  return useQuery({
    queryKey: ['mrp-lead-times'],
    queryFn: () => authedFetch<{ leadTimes: WarehouseLeadTimes }>(`/mrp-lead-times`),
    staleTime: 60_000,
  });
}

export function useUpdateCategoryLeadTime() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { warehouseId: string | null; category: LeadCategory; leadDays: number }) =>
      authedFetch<{ ok: true; warehouseId: string | null; category: LeadCategory; leadDays: number }>(`/mrp-lead-times`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mrp-lead-times'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
    },
    onError: writeFailed,
  });
}
