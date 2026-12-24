import { missingVariantAxes } from './so-variant-rule';

export function isSofaItemGroup(itemGroup: string | null | undefined): boolean {
  return (itemGroup ?? '').toLowerCase() === 'sofa';
}

export function adjustmentIncreaseErrors(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
  batchNo: string | null | undefined,
  itemCode: string | null,
): string[] {
  const errors: string[] = [];

  const missing = missingVariantAxes(itemGroup, variants, itemCode);
  if (missing.length > 0) {
    const labels = missing.map((m) => m.label).join(', ');
    const cat = (itemGroup ?? '').toLowerCase();
    errors.push(`Fill the ${labels} for this ${cat || 'item'} so the found stock matches the right orders.`);
  }

  if (isSofaItemGroup(itemGroup) && !(batchNo ?? '').trim()) {
    errors.push('Sofa stock needs a Batch Number, otherwise it can never be allocated to an order later.');
  }

  return errors;
}
