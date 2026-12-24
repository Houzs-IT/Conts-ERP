import { variantCategoryOf } from './renovationVariantCategory';

export const VARIANT_EDITOR_GROUPS: ReadonlySet<string> = new Set(['sofa', 'bedframe', 'fabric_accessory', 'curtain']);

export const showsVariantEditor = (category: string | null | undefined): boolean =>
  Boolean(category) && VARIANT_EDITOR_GROUPS.has(category ?? '');

export const extraFabricCodesOf = (variants: Record<string, unknown>): string[] =>
  Array.isArray(variants.extraFabricCodes) ? variants.extraFabricCodes.map((code) => String(code ?? '')) : [];

type SkuCategoryFields = { category: string; sub_category?: string | null };

export const purchaseLineVariantCategory = (
  lineCategory: string | null | undefined,
  sku: SkuCategoryFields | undefined,
): string => {
  const skuVariantCategory = sku ? variantCategoryOf(sku.category, sku.sub_category).toLowerCase() : '';
  return skuVariantCategory === 'curtain' ? skuVariantCategory : (lineCategory ?? '');
};
