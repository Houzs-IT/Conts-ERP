export interface SkuItemGroup<Sku> {
  key: string;
  parentCode: string | null;
  parentName: string | null;
  skus: Sku[];
}

export interface SkuItemReader<Sku> {
  key: (sku: Sku) => string;
  parentCode: (sku: Sku) => string | null | undefined;
  parentName: (sku: Sku) => string | null | undefined;
  size: (sku: Sku) => string | null | undefined;
}

const NO_NUMBER = Number.POSITIVE_INFINITY;
const sizeNumber = (size: string | null | undefined): number => {
  const parsed = Number.parseFloat(size ?? '');
  return Number.isFinite(parsed) ? parsed : NO_NUMBER;
};

export function compareSizes(left: string | null | undefined, right: string | null | undefined): number {
  const leftNumber = sizeNumber(left);
  const rightNumber = sizeNumber(right);
  if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1;
  return (left ?? '').localeCompare(right ?? '');
}

export function groupSkusByItem<Sku>(skus: readonly Sku[], read: SkuItemReader<Sku>): Array<SkuItemGroup<Sku>> {
  const groups = new Map<string, SkuItemGroup<Sku>>();
  for (const sku of skus) {
    const key = read.key(sku);
    const group = groups.get(key);
    if (group) group.skus.push(sku);
    else groups.set(key, { key, parentCode: read.parentCode(sku) ?? null, parentName: read.parentName(sku) ?? null, skus: [sku] });
  }
  for (const group of groups.values()) group.skus.sort((left, right) => compareSizes(read.size(left), read.size(right)));
  return [...groups.values()];
}

export interface CatalogItemFields {
  code: string;
  size_label?: string | null;
  itemKey?: string;
  parentCode?: string | null;
  parentName?: string | null;
}

export const catalogItemReader: SkuItemReader<CatalogItemFields> = {
  key: (sku) => sku.itemKey ?? sku.code,
  parentCode: (sku) => sku.parentCode,
  parentName: (sku) => sku.parentName,
  size: (sku) => sku.size_label,
};

export interface StockItemFields {
  item_code: string;
  item_key?: string;
  parent_code?: string | null;
  parent_name?: string | null;
  size_label?: string | null;
}

export const stockItemReader: SkuItemReader<StockItemFields> = {
  key: (sku) => sku.item_key ?? sku.item_code,
  parentCode: (sku) => sku.parent_code,
  parentName: (sku) => sku.parent_name,
  size: (sku) => sku.size_label,
};

export const TIN_SIZE_HINT = 'Type the size as a number of litres, more than 0.';

export const tinSizeLabelOf = (litres: string): string | null => {
  const litreCount = Number(litres);
  return litres.trim() !== '' && Number.isFinite(litreCount) && litreCount > 0 ? `${litreCount}L` : null;
};

const LITRE_CONTAINER_UOMS = new Set(['CAN', 'PAIL', 'DRUM', 'BTL']);

export const isSoldByLitreContainer = (uom: string): boolean => LITRE_CONTAINER_UOMS.has(uom.trim().toUpperCase());
