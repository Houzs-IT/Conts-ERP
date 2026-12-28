export type ReceiptStatus = 'HANDED_IN' | 'CHECKED' | 'TOPPED_UP' | 'PAID_BACK' | 'REJECTED' | 'REPAID' | 'WRITTEN_OFF' | 'REPLACED' | 'RENO_REVIEW';
export type LineDepartment = 'rental' | 'supply' | 'shared';
export const MAX_LINES = 100;
export interface FloatEvent { kind: 'PAID_IN' | 'RETURNED' | 'REPAID'; amountSen: number }

export function floatBalance(events: FloatEvent[], receipts: { amountSen: number; status: ReceiptStatus }[], openingSen = 0): number {
  let sen = openingSen;
  for (const e of events) sen += e.kind === 'RETURNED' ? -e.amountSen : e.amountSen;
  for (const r of receipts) if (r.status !== 'REPLACED') sen -= r.amountSen;
  return sen;
}

export function topUpAmount(floatSen: number, balanceSen: number): number {
  return Math.max(0, floatSen - balanceSen);
}

export function lowBalance(floatSen: number, balanceSen: number, warnPct: number): boolean {
  return floatSen > 0 && balanceSen * 100 < floatSen * warnPct;
}

export function resolveFloatId(userId: string, departmentId: string | null, overrides: Map<string, string>,
  activeFloatByDept: Map<string, string>): string | null {
  return overrides.get(userId) ?? (departmentId ? activeFloatByDept.get(departmentId) ?? null : null);
}

export function lineDepartment(side: string | null | undefined): LineDepartment {
  return side === 'conts' ? 'rental' : side === 'dream_crafter' ? 'supply' : 'shared';
}

/** Whether a receipt's project lines count as used in the project limit. Its money is spent from the moment it is
 *  handed in, so it counts until its own pay-back voucher has posted (that voucher's lines count from then); a repaid
 *  or written-off rejection, a replaced receipt, and a rejected one finance never paid, no longer count. */
export function receiptCountsForLimit(r: { status: ReceiptStatus; floatId: string | null }): boolean {
  if (r.status === 'REJECTED') return r.floatId != null;
  return r.status !== 'REPLACED' && r.status !== 'REPAID' && r.status !== 'WRITTEN_OFF' && r.status !== 'PAID_BACK';
}
