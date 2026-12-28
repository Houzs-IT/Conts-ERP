export const strOrNull = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
};

export const intOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};

export const flag = (v: unknown): 0 | 1 | null => {
  if (v === undefined) return null;
  return v === true || v === 1 || v === '1' ? 1 : 0;
};

export const genId = (prefix: string): string => `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

export function lineDiscountShare(lineDiscountSen: number, lineQty: number, alreadyMovedQty: number, movingQty: number): number {
  const discount = Math.max(0, Math.trunc(Number(lineDiscountSen) || 0));
  const qty = Number(lineQty) || 0;
  if (discount === 0 || qty <= 0) return 0;
  const before = Math.min(qty, Math.max(0, Number(alreadyMovedQty) || 0));
  const after = Math.min(qty, before + Math.max(0, Number(movingQty) || 0));
  const upTo = (q: number) => (q >= qty ? discount : Math.round((discount * q) / qty));
  return upTo(after) - upTo(before);
}

export const lineDiscountOf = (qty: number, unitPriceSen: number, lineTotalSen: number): number =>
  Math.max(0, qty * unitPriceSen - lineTotalSen);
