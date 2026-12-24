import { buildVariantSummary } from '../shared/variant-summary';

export type AllocationRow = { id: string; seq: number; qty: number; so_item_id: string | null };

export type AllocationRefusal = {
  error: 'invalid_qty' | 'allocation_exceeds_line_qty' | 'allocation_not_found';
  message: string;
  lineQty?: number;
  allocatedQty?: number;
  remainingQty?: number;
};

const badQty = (qty: unknown): AllocationRefusal | null => {
  const q = Number(qty);
  if (!Number.isInteger(q) || q <= 0) {
    return { error: 'invalid_qty', message: 'Allocation qty must be a whole number of at least 1.' };
  }
  return null;
};

const exceeds = (lineQty: number, otherSum: number, qty: number): AllocationRefusal | null => {
  if (otherSum + qty > lineQty) {
    return {
      error: 'allocation_exceeds_line_qty',
      message: `This line orders ${lineQty}; ${otherSum} of that is already allocated, so at most ${Math.max(0, lineQty - otherSum)} more can be.`,
      lineQty,
      allocatedQty: otherSum,
      remainingQty: Math.max(0, lineQty - otherSum),
    };
  }
  return null;
};

export function planAllocationCreate(
  lineQty: number,
  existing: ReadonlyArray<Pick<AllocationRow, 'qty'>>,
  qty: unknown,
): { refusal: AllocationRefusal } | { refusal: null; qty: number; seq: number } {
  const invalid = badQty(qty);
  if (invalid) return { refusal: invalid };
  const q = Number(qty);
  const otherSum = existing.reduce((s, a) => s + Number(a.qty ?? 0), 0);
  const over = exceeds(Number(lineQty ?? 0), otherSum, q);
  if (over) return { refusal: over };
  return { refusal: null, qty: q, seq: existing.length + 1 };
}

export function planAllocationQtyUpdate(
  lineQty: number,
  existing: ReadonlyArray<Pick<AllocationRow, 'id' | 'qty'>>,
  allocationId: string,
  qty: unknown,
): { refusal: AllocationRefusal } | { refusal: null; qty: number } {
  const self = existing.find((a) => a.id === allocationId);
  if (!self) {
    return { refusal: { error: 'allocation_not_found', message: 'That allocation no longer exists on this line.' } };
  }
  if (qty === undefined) return { refusal: null, qty: Number(self.qty ?? 0) };
  const invalid = badQty(qty);
  if (invalid) return { refusal: invalid };
  const q = Number(qty);
  const otherSum = existing
    .filter((a) => a.id !== allocationId)
    .reduce((s, a) => s + Number(a.qty ?? 0), 0);
  const over = exceeds(Number(lineQty ?? 0), otherSum, q);
  if (over) return { refusal: over };
  return { refusal: null, qty: q };
}

export function resequenceAfterDelete(
  existing: ReadonlyArray<Pick<AllocationRow, 'id' | 'seq'>>,
  deletedId: string,
): Array<{ id: string; seq: number }> {
  const survivors = existing
    .filter((a) => a.id !== deletedId)
    .sort((a, b) => a.seq - b.seq);
  const moves: Array<{ id: string; seq: number }> = [];
  survivors.forEach((a, i) => {
    const want = i + 1;
    if (a.seq !== want) moves.push({ id: a.id, seq: want });
  });
  return moves;
}

export const allocationSubNumber = (poNumber: string | null | undefined, seq: number): string =>
  `${poNumber ?? ''}-${String(seq).padStart(2, '0')}`;

export function planStockRelease(
  lineQty: number,
  existing: AllocationRow[],
): { seq: number; qty: number } | null {
  const allocated = existing.reduce((s, a) => s + Number(a.qty ?? 0), 0);
  const remaining = Math.max(0, Number(lineQty ?? 0) - allocated);
  if (remaining <= 0) return null;
  return { seq: existing.length + 1, qty: remaining };
}

export function specSignature(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
): string {
  return buildVariantSummary(itemGroup, variants).replace(/\s+/g, ' ').trim().toUpperCase();
}

export function specMatches(
  a: { itemGroup: string | null | undefined; variants: Record<string, unknown> | null | undefined },
  b: { itemGroup: string | null | undefined; variants: Record<string, unknown> | null | undefined },
): boolean {
  return specSignature(a.itemGroup, a.variants) === specSignature(b.itemGroup, b.variants);
}
