export type AllocSource = 'stock' | 'po' | 'shortage';

export function allocSourceOf(
  shortageQty: number | null | undefined,
  poNumber: string | null | undefined,
): AllocSource {
  if ((shortageQty ?? 0) > 0) return 'shortage';
  if (typeof poNumber === 'string' && poNumber.trim() !== '') return 'po';
  return 'stock';
}

export function allocSourceCoveringPo(
  shortageQty: number | null | undefined,
  poNumber: string | null | undefined,
): AllocSource {
  if (typeof poNumber === 'string' && poNumber.trim() !== '') return 'po';
  return (shortageQty ?? 0) > 0 ? 'shortage' : 'stock';
}
