import { z } from 'zod';
import { PAYMENT_METHOD_CODES } from '../shared/payment-methods';

/**
 * One row of the optional `payments[]` on an SO create (the POS split-payment
 * shape, Loo 2026-06-06). Validated STRICTLY — unlike the tolerant
 * single-deposit fallback, a money row must never be silently dropped.
 */
export const soCreatePaymentSchema = z.object({
  method:            z.enum([...PAYMENT_METHOD_CODES, 'converted']),
  convertedFromDocNo: z.string().trim().min(1).optional().nullable(),
  amountSen:       z.number().int().positive(),
  approvalCode:      z.string().optional().nullable(),
  merchantProvider:  z.string().trim().min(1).optional().nullable(),
  installmentMonths: z.number().int().min(0).max(60).optional().nullable(),
  uploadSessionId:   z.string().min(1).optional().nullable(),
});

export const soCreatePaymentsSchema = z.array(soCreatePaymentSchema).min(1).max(10);

export type SoCreatePayment = z.infer<typeof soCreatePaymentSchema>;

export type PendingSlipRow = { r2_key: string | null; status: string };

export type CreatePaymentSlipPlan =
  | { ok: true; slipKeys: Array<string | null> }
  | { ok: false; reason: string };

export function claimedSlipSessionIds(
  rows: ReadonlyArray<Pick<SoCreatePayment, 'uploadSessionId'>>,
): string[] {
  const ids = rows.map((r) => r.uploadSessionId ?? '').filter((id) => id !== '');
  return [...new Set(ids)];
}

export function planCreatePaymentSlips(
  rows: ReadonlyArray<Pick<SoCreatePayment, 'uploadSessionId'>>,
  found: ReadonlyMap<string, PendingSlipRow>,
): CreatePaymentSlipPlan {
  const claimed = rows.map((r) => r.uploadSessionId ?? '').filter((id) => id !== '');
  if (new Set(claimed).size !== claimed.length) {
    return { ok: false, reason: 'Each payment needs its own slip.' };
  }

  const slipKeys: Array<string | null> = [];
  for (let i = 0; i < rows.length; i++) {
    const sessionId = rows[i]?.uploadSessionId ?? '';
    if (sessionId === '') { slipKeys.push(null); continue; }
    const row = found.get(sessionId);
    /* 'uploaded' only — a 'promoted' session already belongs to an earlier
       payment, so accepting it here is the replay this guard exists for. */
    if (!row || row.status !== 'uploaded' || !row.r2_key) {
      return { ok: false, reason: `Payment ${i + 1} slip missing or not uploaded.` };
    }
    slipKeys.push(row.r2_key);
  }
  return { ok: true, slipKeys };
}
