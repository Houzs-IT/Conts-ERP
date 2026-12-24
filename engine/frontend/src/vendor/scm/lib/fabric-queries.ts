import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { serviceNotify } from './dialog-service';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

const fabricWriteFailed = (err: unknown) => {
  void serviceNotify({
    title: 'That change was not saved',
    body: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
    tone: 'error',
  });
};

export type FabricCategoryValue = 'B.M-FABR' | 'S-FABR' | 'S.M-FABR' | 'LINING' | 'WEBBING';
export type FabricTier = 'PRICE_1' | 'PRICE_2' | 'PRICE_3';
export type FabricTierField = 'sofaPriceTier' | 'bedframePriceTier' | 'curtainPriceTier';

export type FabricTrackingRow = {
  id: string;
  fabric_code: string;
  fabric_description: string | null;
  fabric_category: FabricCategoryValue | null;
  price_tier: FabricTier | null;
  sofa_price_tier: FabricTier | null;
  bedframe_price_tier: FabricTier | null;
  curtain_price_tier: FabricTier | null;
  price_sen: number;
  soh_sen: number;
  po_outstanding_sen: number;
  last_month_usage_sen: number;
  one_week_usage_sen: number;
  two_weeks_usage_sen: number;
  one_month_usage_sen: number;
  shortage_sen: number;
  reorder_point_sen: number;
  supplier: string | null;
  supplier_code: string | null;
  lead_time_days: number;
  series: string | null;
  is_active?: boolean | null;
  is_for_sofa?: boolean;
  is_for_bedframe?: boolean;
  is_for_curtain?: boolean;
};

export type FabricUseField = 'isForSofa' | 'isForBedframe' | 'isForCurtain';

export const FABRIC_USES = [
  { field: 'isForSofa', column: 'is_for_sofa', label: 'Sofa' },
  { field: 'isForBedframe', column: 'is_for_bedframe', label: 'Bedframe' },
  { field: 'isForCurtain', column: 'is_for_curtain', label: 'Curtain' },
] as const satisfies readonly { field: FabricUseField; column: keyof FabricTrackingRow; label: string }[];

export const isFabricForUse = (fabric: FabricTrackingRow, column: (typeof FABRIC_USES)[number]['column']): boolean =>
  fabric[column] !== false;

/* The NON-SENSITIVE subset served by GET /fabric-tracking/lite — name + price
   tiers, NO cost/stock. Everything the SO fabric dropdown + PC-Order detail need
   to pick a fabric and price a line, and safe to read without products access
   (the full FabricTrackingRow carries cost/stock and stays gated). */
export const inactiveFabricCodeSet = (
  rows: readonly { fabric_code?: string | null; is_active?: boolean | null }[],
): Set<string> => {
  const retired = new Set<string>();
  const live = new Set<string>();
  for (const r of rows) {
    const code = (r.fabric_code ?? '').trim();
    if (!code) continue;
    if (r.is_active === false) retired.add(code);
    else live.add(code);
  }
  for (const code of live) retired.delete(code);
  return retired;
};

export type FabricLite = Pick<
  FabricTrackingRow,
  | 'id'
  | 'fabric_code'
  | 'fabric_description'
  | 'supplier_code'
  | 'fabric_category'
  | 'price_tier'
  | 'sofa_price_tier'
  | 'bedframe_price_tier'
  | 'curtain_price_tier'
  | 'series'
  | 'is_active'
>;

export function fabricDualCode(internal: string, supplierCode?: string | null): string {
  const ext = supplierCode?.trim();
  return ext ? `${internal} (${ext})` : internal;
}

export function fabricOptionLabel(
  f: Pick<FabricTrackingRow, 'fabric_code' | 'supplier_code' | 'fabric_description' | 'series'>,
): string {
  const code = fabricDualCode(f.fabric_code, f.supplier_code);
  const desc = f.fabric_description?.trim() || f.series?.trim() || '';
  return desc ? `${code} — ${desc}` : code;
}

export function useFabricTrackings(opts?: {
  category?: FabricCategoryValue;
  search?: string;
  includeRetired?: boolean;
}) {
  return useQuery({
    queryKey: ['fabric-tracking', opts?.category ?? 'all', opts?.search ?? ''],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (opts?.category) params.set('category', opts.category);
      if (opts?.search) params.set('search', opts.search);
      const res = await authedFetch<{ fabrics: FabricTrackingRow[] }>(
        `/fabric-tracking${params.toString() ? `?${params.toString()}` : ''}`,
        { signal },
      );
      return res.fabrics;
    },
    select: (fabrics: FabricTrackingRow[]) =>
      opts?.includeRetired === false
        ? fabrics.filter((f) => f.is_active !== false)
        : fabrics,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

/* DISPLAY/PICK read — names + price tiers only, hits GET /fabric-tracking/lite
   which is openRead (no cost/stock). Use this on surfaces gated by scm.sales.* /
   scm.consignment.* (the SO fabric dropdown, PC-Order detail) so a user without
   scm.procurement.products does NOT hit the 403 the full useFabricTrackings gave
   them. The full hook stays for the products/fabric pages that show cost/stock. */
export function useFabricTrackingsLite(opts?: {
  category?: FabricCategoryValue;
  search?: string;
  includeRetired?: boolean;
}) {
  return useQuery({
    queryKey: ['fabric-tracking-lite', opts?.category ?? 'all', opts?.search ?? ''],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (opts?.category) params.set('category', opts.category);
      if (opts?.search) params.set('search', opts.search);
      const res = await authedFetch<{ fabrics: FabricLite[] }>(
        `/fabric-tracking/lite${params.toString() ? `?${params.toString()}` : ''}`,
        { signal },
      );
      return res.fabrics;
    },
    select: (fabrics: FabricLite[]) =>
      opts?.includeRetired === false
        ? fabrics.filter((f) => f.is_active !== false)
        : fabrics,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

export function useUpdateFabricTier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; field: FabricTierField; tier: FabricTier }) => {
      return authedFetch<{ ok: true; affectedProducts: number | null; fabricCode: string | null }>(
        `/fabric-tracking/${args.id}/tier`,
        {
          method: 'PATCH',
          body: JSON.stringify({ field: args.field, tier: args.tier }),
        },
      );
    },
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['fabric-tracking'] });
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
      const tierLabel = vars.tier.replace('PRICE_', 'P');
      const fieldLabel = vars.field === 'bedframePriceTier' ? 'bedframe' : vars.field === 'curtainPriceTier' ? 'curtain' : 'sofa';
      if (res.affectedProducts === null) {
        void serviceNotify({
          title: `Tier updated → ${tierLabel}`,
          body:
            `The tier change was saved. How many ${fieldLabel} products it affects could not be read, ` +
            `so no number is shown.`,
        });
      } else if (res.affectedProducts > 0) {
        void serviceNotify({
          title: `Tier updated → ${tierLabel}`,
          body:
            `${res.affectedProducts} ${fieldLabel} product${res.affectedProducts === 1 ? '' : 's'} ` +
            `tagged with fabric ${res.fabricCode ?? ''} now reflect the new tier when read.`,
        });
      }
    },
    onError: fabricWriteFailed,
  });
}

export function useUpdateFabricSupplierCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; supplierCode: string | null }) => {
      return authedFetch<{ ok: true; supplierCode: string | null }>(
        `/fabric-tracking/${args.id}/supplier-code`,
        {
          method: 'PATCH',
          body: JSON.stringify({ supplierCode: args.supplierCode }),
        },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export function useUpdateFabricSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; series: string | null }) => {
      return authedFetch<{ ok: true; series: string | null }>(
        `/fabric-tracking/${args.id}/series`,
        {
          method: 'PATCH',
          body: JSON.stringify({ series: args.series }),
        },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export function useUpdateFabricActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; isActive: boolean }) => {
      return authedFetch<{ ok: true; isActive: boolean }>(
        `/fabric-tracking/${args.id}/active`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: args.isActive }),
        },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export function useUpdateFabricDescription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; description: string | null }) => {
      return authedFetch<{ ok: true; description: string | null }>(
        `/fabric-tracking/${args.id}/description`,
        {
          method: 'PATCH',
          body: JSON.stringify({ description: args.description }),
        },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export type NewFabric = {
  id?: string;
  fabricCode: string;
  fabricDescription?: string;
  fabricCategory?: FabricCategoryValue;
  sofaPriceTier?: FabricTier;
  bedframePriceTier?: FabricTier;
  curtainPriceTier?: FabricTier;
  isForSofa?: boolean;
  isForBedframe?: boolean;
  isForCurtain?: boolean;
  supplierCode?: string;
  series?: string;
  priceSen?: number;
  label?: string;
  colours?: Array<{ colourId?: string; label: string; swatchHex?: string }>;
};
export function useCreateFabric() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewFabric) =>
      authedFetch<{ fabric: FabricTrackingRow; fabricLibraryId?: string; libraryWarning?: string | null }>(`/fabric-tracking`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export type BulkUpsertResult = {
  upserted: number;
  errors:   Array<{ index: number; reason: string }>;
};
export function useBulkUpsertFabrics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rows: Array<Record<string, unknown>>) =>
      authedFetch<BulkUpsertResult>(`/fabric-tracking/bulk-upsert`, {
        method: 'POST',
        body: JSON.stringify({ rows }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export function useUpdateFabricUse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { id: string; fabricCode: string; field: FabricUseField; isForUse: boolean }) =>
      authedFetch<BulkUpsertResult>(`/fabric-tracking/bulk-upsert`, {
        method: 'POST',
        body: JSON.stringify({ rows: [{ id: args.id, fabricCode: args.fabricCode, [args.field]: args.isForUse }] }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export function useDeleteFabric() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<void>(`/fabric-tracking/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
    onError: fabricWriteFailed,
  });
}

export type FabricColourRow = {
  fabricId: string;
  colourId: string;
  label: string | null;
  swatchHex: string | null;
  sortOrder: number;
};

export const useFabricColoursActive = () =>
  useQuery({
    queryKey: ['fabric-colours', 'active'],
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<FabricColourRow[]> => {
      const res = await authedFetch<{ colours: FabricColourRow[] }>('/fabric-colours', { signal });
      return res.colours ?? [];
    },
  });

export const useFabricColoursSearch = (
  q: string,
  opts: { enabled: boolean; itemCode: string | null },
) => {
  const trimmed = q.trim();
  const item = (opts.itemCode ?? '').trim();
  return useQuery({
    queryKey: ['fabric-colours', 'search', trimmed, item],
    staleTime: 60_000,
    enabled: opts.enabled && trimmed.length >= 2,
    queryFn: async ({ signal }): Promise<FabricColourRow[]> => {
      const itemParam = item ? `&itemCode=${encodeURIComponent(item)}` : '';
      const res = await authedFetch<{ colours: FabricColourRow[] }>(
        `/fabric-colours?q=${encodeURIComponent(trimmed)}&limit=50${itemParam}`,
        { signal },
      );
      return res.colours ?? [];
    },
  });
};

export const useFabricColourByCode = (code: string | null | undefined) => {
  const c = (code ?? '').trim();
  return useQuery({
    queryKey: ['fabric-colours', 'by-code', c],
    staleTime: 60_000,
    enabled: c.length > 0,
    queryFn: async (): Promise<FabricColourRow | null> => {
      const res = await authedFetch<{ colours: FabricColourRow[] }>(
        `/fabric-colours?q=${encodeURIComponent(c)}&limit=50`,
      );
      const rows = res.colours ?? [];
      return rows.find((r) => r.colourId === c) ?? null;
    },
  });
};
