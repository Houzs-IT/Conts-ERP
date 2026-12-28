import { useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { RENOVATION_GROUPS, SUB_CATEGORIES, UOMS, categoryMatches, rememberSubCategories, subCategoriesOf, uomPrintLabel, type CatalogGroup, type SubCategoryDef, type UomDef } from '../../shared/renovation-catalog';
import { MFG_PRODUCT_CATEGORIES, liveCategoryRows, mfgCategoryLabel, rememberCategories } from '../../shared/product-categories';
import { CONTS_RENOVATION_CATALOG } from '../../../conts/catalog';

export interface CatalogGroupRow { code: string; label: string; sort_order?: number; active?: boolean }

type CatalogResponse = { groups?: CatalogGroupRow[]; subCategories: SubCategoryDef[]; uoms?: UomDef[]; canEdit: boolean };

const KEY = ['renovation-catalog'] as const;

const hiddenGroups = new Set<string>();

export function useRenovationCatalog() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => authedFetch<CatalogResponse>('/renovation-catalog'),
    staleTime: 5 * 60_000,
  });
  const all: readonly SubCategoryDef[] = q.data?.subCategories ?? SUB_CATEGORIES;
  const uoms: readonly UomDef[] = q.data?.uoms ?? UOMS;
  const allGroups: readonly CatalogGroupRow[] = q.data?.groups ?? RENOVATION_GROUPS;
  const groups = useMemo(() => allGroups.filter((g) => g.active !== false), [allGroups]);
  useEffect(() => {
    if (q.data?.groups) {
      rememberCategories(q.data.groups);
      hiddenGroups.clear();
      for (const g of q.data.groups) if (g.active === false) hiddenGroups.add(g.code);
    }
    if (q.data?.subCategories) rememberSubCategories(q.data.subCategories);
  }, [q.data]);
  const read = useMemo(() => ({
    pickable: (group: CatalogGroup, keep?: string | null) =>
      subCategoriesOf(group, all).filter((s) => s.active !== false || s.code === keep),
    label: (code: string | null | undefined): string => (code ? (all.find((s) => s.code === code)?.label ?? code) : ''),
    pickableUoms: (keep?: string | null) => uoms.filter((u) => u.active !== false || u.code === keep),
    uomPrint: (code: string | null | undefined): string => uomPrintLabel(code, uoms),
  }), [all, uoms]);
  return { query: q, all, uoms, groups, allGroups, canEdit: q.data?.canEdit ?? false, ...read };
}

export function useCategoryOptions(): Array<{ value: string; label: string }> {
  const { groups } = useRenovationCatalog();
  return useMemo(
    () => (CONTS_RENOVATION_CATALOG
      ? groups.map((g) => ({ value: g.code, label: g.label }))
      : MFG_PRODUCT_CATEGORIES.map((c) => ({ value: c as string, label: mfgCategoryLabel(c) }))),
    [groups],
  );
}

export function categoryOptionsNow(): Array<{ value: string; label: string }> {
  if (!CONTS_RENOVATION_CATALOG) return MFG_PRODUCT_CATEGORIES.map((c) => ({ value: c as string, label: mfgCategoryLabel(c) }));
  const live = liveCategoryRows();
  return (live.length > 0 ? live : RENOVATION_GROUPS).filter((g) => !hiddenGroups.has(g.code)).map((g) => ({ value: g.code, label: g.label }));
}

export function withRowCategories(
  options: ReadonlyArray<{ value: string; label: string }>,
  stored: ReadonlyArray<string | null | undefined>,
): Array<{ value: string; label: string }> {
  const out = [...options];
  for (const raw of stored) {
    const v = String(raw ?? '').trim();
    if (v && !out.some((o) => categoryMatches(v, o.value))) out.push({ value: v, label: mfgCategoryLabel(v) });
  }
  return out;
}

export function CategoryMasterSync() {
  useRenovationCatalog();
  return null;
}

export function useAddSubCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { group: CatalogGroup; label: string }) =>
      authedFetch<{ ok: boolean; code: string }>('/renovation-catalog/sub-categories', { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateSubCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...patch }: { code: string; label?: string; sortOrder?: number; active?: boolean }) =>
      authedFetch<{ ok: boolean }>(`/renovation-catalog/sub-categories/${encodeURIComponent(code)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export interface SubCategoryUse { text: string; canDelete: boolean }

export function useSubCategoryUses(enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'sub-category-uses'],
    queryFn: () => authedFetch<{ uses: Record<string, SubCategoryUse> }>('/renovation-catalog/sub-categories/uses'),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useDeleteSubCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      authedFetch<{ ok: boolean }>(`/renovation-catalog/sub-categories/${encodeURIComponent(code)}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...patch }: { code: string; label?: string; sortOrder?: number; active?: boolean }) =>
      authedFetch<{ ok: boolean }>(`/renovation-catalog/groups/${encodeURIComponent(code)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useAddUom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { code: string; label: string; measure: boolean }) =>
      authedFetch<{ ok: boolean; code: string }>('/renovation-catalog/uoms', { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateUom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...patch }: { code: string; label?: string; printLabel?: string; sortOrder?: number; active?: boolean }) =>
      authedFetch<{ ok: boolean }>(`/renovation-catalog/uoms/${encodeURIComponent(code)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteUom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      authedFetch<{ ok: boolean }>(`/renovation-catalog/uoms/${encodeURIComponent(code)}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
