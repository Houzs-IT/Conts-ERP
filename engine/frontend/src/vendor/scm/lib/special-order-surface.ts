import { useSkuCategoryByCode } from './mfg-products-queries';

const POOLED = new Set(['accessory', 'others']);

const STANDALONE = new Set(['mattress', 'accessory', 'fabric_accessory', 'others']);

export type SpecialOrderSurface = {
  block: boolean;
  optionPicker: boolean;
};

export function specialOrderSurface(input: {
  category: string;
  hasItemCode: boolean;
  pickedSpecialCount: number;
}): SpecialOrderSurface {
  const cat = input.category.trim().toLowerCase();
  if (!input.hasItemCode || !STANDALONE.has(cat)) return { block: false, optionPicker: false };
  return {
    block: true,
    optionPicker: !POOLED.has(cat) || input.pickedSpecialCount > 0,
  };
}

export function useSpecialOrderSurface(input: {
  itemCode: string;
  fallbackCategory: string;
  pickedSpecialCount: number;
}): SpecialOrderSurface {
  const q = useSkuCategoryByCode(input.itemCode || undefined);
  return specialOrderSurface({
    category: String(q.data ?? '').toLowerCase() || input.fallbackCategory,
    hasItemCode: Boolean(input.itemCode),
    pickedSpecialCount: input.pickedSpecialCount,
  });
}
