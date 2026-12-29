import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkIn } from './paginate-all';
import { pgrestIn } from './pgrest-in-list';

export interface SkuItemFilters {
  companyId: number;
  companySide: string | null;
  hasAllStatuses: boolean;
  categories: string[] | null;
  group: string | null;
  sub: string | null;
  branding: string | null;
  search: string | null;
  shouldSearchBrand: boolean;
  searchCodes: string[];
  sortColumn: string;
  limit: number;
  offset: number;
}

export interface SkuItem {
  itemKey: string;
  parentCode: string | null;
  parentName: string | null;
  codes: string[];
}

export type SkuItemPage =
  | { ok: true; items: SkuItem[]; itemTotal: number; skuTotal: number; hasMore: boolean }
  | { ok: false; reason: string };

interface SkuItemPageRow {
  item_key: string;
  parent_code: string | null;
  parent_name: string | null;
  codes: string[];
  item_total: number | string;
  sku_total: number | string;
}

export async function loadSkuItemPage(supabase: SupabaseClient, filters: SkuItemFilters): Promise<SkuItemPage> {
  const { data: pageRows, error } = await supabase.rpc('sku_item_page', {
    p_company_id: filters.companyId,
    p_side: filters.companySide,
    p_all_statuses: filters.hasAllStatuses,
    p_categories: filters.categories,
    p_group: filters.group,
    p_sub: filters.sub,
    p_branding: filters.branding,
    p_search: filters.search,
    p_search_brand: filters.shouldSearchBrand,
    p_search_codes: filters.searchCodes,
    p_sort: filters.sortColumn,
    p_limit: filters.limit + 1,
    p_offset: filters.offset,
  });
  if (error) return { ok: false, reason: error.message };
  const itemRows = (pageRows ?? []) as SkuItemPageRow[];
  return {
    ok: true,
    items: itemRows.slice(0, filters.limit).map((row) => ({
      itemKey: row.item_key, parentCode: row.parent_code, parentName: row.parent_name, codes: row.codes,
    })),
    itemTotal: Number(itemRows[0]?.item_total ?? 0),
    skuTotal: Number(itemRows[0]?.sku_total ?? 0),
    hasMore: itemRows.length > filters.limit,
  };
}

export function rowsByItem<Row extends { code?: unknown }>(items: readonly SkuItem[], rows: readonly Row[]): Array<Row & Omit<SkuItem, 'codes'>> {
  const rowByCode = new Map(rows.map((row) => [String(row.code), row]));
  return items.flatMap(({ codes, ...item }) => codes.flatMap((code) => {
    const row = rowByCode.get(code);
    return row ? [{ ...row, ...item }] : [];
  }));
}

const textOf = (field: unknown): string => (typeof field === 'string' ? field : '');

export function itemOfSku(sku: Record<string, unknown>): Omit<SkuItem, 'codes'> {
  const parentCode = textOf(sku.base_model);
  const size = textOf(sku.size_label);
  const modelId = textOf(sku.model_id);
  if (sku.category_group !== 'RAW' || !size || !parentCode || !modelId) return { itemKey: textOf(sku.id), parentCode: null, parentName: null };
  const name = textOf(sku.name);
  return { itemKey: modelId, parentCode, parentName: name.endsWith(` ${size}`) ? name.slice(0, -size.length - 1) : name };
}

export interface SkuItemFields {
  item_key: string;
  parent_code: string | null;
  parent_name: string | null;
  size_label: string | null;
}
export type OtherSize = SkuItemFields & { item_code: string; product_name: string };
type SkuItemViewRow = SkuItemFields & { code: string; name: string };

const SKU_ITEM_COLUMNS = 'code, name, item_key, parent_code, parent_name, size_label';

export type ItemsOfSkus =
  | { ok: true; itemByCode: Map<string, SkuItemFields>; otherSizes: OtherSize[] }
  | { ok: false; reason: string };

export async function loadItemsOfSkus(
  codes: readonly string[],
  scope: <Query>(query: Query) => Query,
  supabase: SupabaseClient,
): Promise<ItemsOfSkus> {
  const readItems = (column: 'code' | 'item_key', batch: string[]) =>
    pgrestIn(scope(supabase.from('v_sku_items').select(SKU_ITEM_COLUMNS)), column, batch);
  const own = await chunkIn<SkuItemViewRow>([...new Set(codes)], (batch, from, to) => readItems('code', batch).order('code').range(from, to));
  if (own.error) return { ok: false, reason: own.error.message };
  const itemByCode = new Map(own.data.map(({ code, name: _name, ...item }) => [code, item]));
  const sizedKeys = [...new Set(own.data.filter((sku) => sku.parent_code != null).map((sku) => sku.item_key))];
  const family = await chunkIn<SkuItemViewRow>(sizedKeys, (batch, from, to) =>
    readItems('item_key', batch).eq('status', 'ACTIVE').order('code').range(from, to));
  if (family.error) return { ok: false, reason: family.error.message };
  const otherSizes = family.data.filter((sku) => !itemByCode.has(sku.code))
    .map(({ code, name, ...item }) => ({ ...item, item_code: code, product_name: name }));
  return { ok: true, itemByCode, otherSizes };
}

export const normaliseTinSize = (size: string): string => {
  const litres = /^(\d+(?:\.\d+)?)\s*L?$/i.exec(size.trim())?.[1];
  return litres && Number(litres) > 0 ? `${Number(litres)}L` : size.trim();
};
