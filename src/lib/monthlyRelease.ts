/** A held owner debt released a fixed amount a month (chew, 4 Dec 2026: Skyline C-10-13's renovation balance of
 *  RM 7,000 comes off after GRR at RM 1,000 a month; C-12-10's RM 12,000 at RM 2,000). Shared by the release screen
 *  (src/pages/owners/Adjustments.tsx) and the API (functions/api/owners/[id]/adjustments/[adjId].ts), so the preview
 *  is what is saved. Amounts in sen. */

/** The most months one debt can be spread over. */
export const MAX_MONTHLY_PARTS = 60;

export interface MonthlyPart { month: string; amount: number }

/** YYYY-MM moved by whole months. */
const addMonths = (ym: string, by: number): string => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** How many months `total` takes at `monthly` a month (the last one takes what is left); 0 when either is not a whole
 *  amount above zero. */
export function monthlyCount(total: number, monthly: number): number {
  if (!Number.isInteger(total) || !Number.isInteger(monthly) || total <= 0 || monthly <= 0) return 0;
  return Math.ceil(total / monthly);
}

/** The months from `fromMonth` (YYYY-MM) and what each deducts: `monthly` each, the last one what is left. null when it
 *  is not a split (no amount, or `monthly` covers the whole debt in one month) or takes more than MAX_MONTHLY_PARTS. */
export function monthlyParts(total: number, monthly: number, fromMonth: string): MonthlyPart[] | null {
  const n = monthlyCount(total, monthly);
  if (n < 2 || n > MAX_MONTHLY_PARTS || !/^\d{4}-(0[1-9]|1[0-2])$/.test(fromMonth)) return null;
  return Array.from({ length: n }, (_, i) => ({ month: addMonths(fromMonth, i), amount: i < n - 1 ? monthly : total - monthly * (n - 1) }));
}
