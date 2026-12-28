import { normalizeCurrency, safeRate } from './fx';

const MYR = 'MYR';

export function roundRate6(raw: unknown): number {
  return Math.round(safeRate(raw) * 1e6) / 1e6;
}

export type PiRateFacts = {
  piId: string;
  docNo: string | null;
  currency: string | null;
  exchangeRate: string | number | null;
  grnId: string | null;
};

export type RateAdoptionSkipReason =
  | 'nothing_applied'
  | 'myr_invoice'
  /** The voucher carries no usable rate of its own: an MYR voucher, or a foreign
   *  rate of 1 / anything safeRate would fold to 1 — which is the SAME un-rated
   *  hole this module exists to fill, not evidence of what was paid. */
  | 'voucher_rate_unusable'
  /** The voucher and the invoice are denominated differently. An RMB payment says
   *  nothing about a USD invoice's rate, and pv_allocations settles paid_sen at
   *  FACE value, so the two are only comparable in one currency. */
  | 'currency_mismatch'
  | 'already_at_this_rate';

export type RateAdoptionPlan =
  | { action: 'adopt'; rate: number; oldRate: number; grnId: string | null }
  /** The invoice carries a DELIBERATE rate that disagrees. Report, do not write. */
  | { action: 'report_mismatch'; piRate: number; pvRate: number }
  | { action: 'skip'; reason: RateAdoptionSkipReason };

/**
 * THE DECISION TABLE, in evaluation order.
 *
 *   1. applied ≤ 0                     → skip  nothing_applied
 *   2. PI currency is MYR              → skip  myr_invoice           (rate 1 by definition)
 *   3. PV currency is MYR, or the PV
 *      rate is not finite > 0          → skip  voucher_rate_unusable (no evidence to adopt)
 *   4. PV currency ≠ PI currency       → skip  currency_mismatch
 *   5. PI rate is 1 (never rated —
 *      the R2 defect)                  → ADOPT the PV's rate, then re-cost the GRN
 *   6. PI rate === PV rate             → skip  already_at_this_rate
 *   7. PI rate is something else       → report_mismatch, invoice UNCHANGED
 *
 * Row 5 keys on the stored rate being 1 rather than on "is it wrong?", because 1
 * is the only value that is indistinguishable from never having been set: it is
 * what safeRate returns for null / 0 / negative / NaN and what an unfilled
 * currency master returns. A foreign invoice at 1 is not a plausible rate, it is
 * a hole. Every other value is somebody's answer, and row 7 respects it.
 */
export function planPvRateAdoption(input: {
  /** settlePiPaidSen's appliedSen — what the database ACTUALLY moved, never
   *  what the allocation asked for. No money applied ⇒ no evidence of payment. */
  appliedSen: number;
  pvCurrency: string | null;
  pvExchangeRate: string | number | null;
  pi: PiRateFacts;
}): RateAdoptionPlan {
  if (!(Number(input.appliedSen) > 0)) return { action: 'skip', reason: 'nothing_applied' };

  const piCurrency = normalizeCurrency(input.pi.currency);
  if (piCurrency === MYR) return { action: 'skip', reason: 'myr_invoice' };

  const pvCurrency = normalizeCurrency(input.pvCurrency);
  const pvRateRaw = Number(input.pvExchangeRate);
  const pvRate = roundRate6(pvRateRaw);
  /* An MYR voucher's rate is 1 by construction; a non-finite / non-positive foreign
     rate folds to 1; and a foreign rate of EXACTLY 1 is the un-rated hole itself —
     the currency master still reads 1.000000 for RMB, SGD and USD, so a foreign
     voucher raised today defaults to precisely that. None of the three is evidence
     of what was paid, so none may be written onto an invoice: adopting 1 would log a
     "rate adopted" event that changed nothing and fire a pointless re-cost, and — far
     worse — a PV at 1 reaching row 7 would report a MISMATCH against a rate somebody
     had entered correctly, as though the real rate were the suspect one.
     DELIBERATELY STRICTER THAN fx-guard.ts, which honours an operator-typed 1 at the
     GRN/PI POST boundary. It can tell an operator's 1 from an unset master's 1
     because it reads the raw master value before the two are flattened together;
     here only the stored numeric survives, and its provenance is gone. */
  if (pvCurrency === MYR || !Number.isFinite(pvRateRaw) || pvRateRaw <= 0 || pvRate === 1) {
    return { action: 'skip', reason: 'voucher_rate_unusable' };
  }
  if (pvCurrency !== piCurrency) return { action: 'skip', reason: 'currency_mismatch' };

  const piRate = roundRate6(input.pi.exchangeRate);

  if (piRate === 1) return { action: 'adopt', rate: pvRate, oldRate: piRate, grnId: input.pi.grnId };
  if (piRate === pvRate) return { action: 'skip', reason: 'already_at_this_rate' };
  return { action: 'report_mismatch', piRate, pvRate };
}

/**
 * CANCEL-PATH decision — is this invoice currently carrying the rate this voucher
 * established?
 *
 * THE CHOICE THE OWNER MUST KNOW ABOUT (see the PR body and
 * docs/modules/payment-voucher.md): cancelling a voucher unwinds its AP
 * settlement but DELIBERATELY LEAVES THE ADOPTED RATE AND THE RE-COSTED
 * INVENTORY IN PLACE. Reverting is not the conservative option, it is the
 * destructive one: the only value there was to revert TO is 1 — the R2 defect —
 * so "putting it back" would knowingly restore a 1:1 mis-cost and cascade that
 * wrong basis back through every lot, DO and SI the recost had corrected.
 * A cancelled voucher also does not un-happen the bank transfer it recorded; the
 * observed rate remains the best evidence anyone has.
 *
 * So this predicate does not drive a write. It exists so the cancel can NAME the
 * invoices whose rate it is leaving alone, in the History panel, instead of
 * saying nothing and leaving the reader to discover it.
 */
export function isRateRetainedFromPv(input: {
  pvCurrency: string | null;
  pvExchangeRate: string | number | null;
  piCurrency: string | null;
  piExchangeRate: string | number | null;
}): boolean {
  const pvCurrency = normalizeCurrency(input.pvCurrency);
  if (pvCurrency === MYR) return false;
  if (normalizeCurrency(input.piCurrency) !== pvCurrency) return false;
  const pvRate = roundRate6(input.pvExchangeRate);
  if (pvRate === 1) return false;
  return roundRate6(input.piExchangeRate) === pvRate;
}
