export interface LaneCondition { lane: string; require: ('paid_full' | 'slip_verified' | 'driver_assigned' | 'do_signed')[] }

export const checkConditions = (_order: unknown, _conditions: LaneCondition): boolean => {
  throw new Error('checkConditions: not yet implemented (Phase 3)');
};

export const paidPct = (paid: number, total: number): number => {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((paid / total) * 100));
};

export const PROCEED_PAID_THRESHOLD = 0.5;

export const PROCESSING_DATE_PAID_THRESHOLD = 0.30;

export interface ProceedGateInput {
  hasCustomerName: boolean;
  hasAddress: boolean;
  hasPostcode: boolean;
  hasDeliveryDate: boolean;
  paid: number;
  total: number;
  companyCode?: CompanyCode | string | null;
}

export const meetsProceedGate = (i: ProceedGateInput): boolean =>
  proceedGateFailures(i).length === 0;

export type ProceedGateCondition =
  | 'customer_name'
  | 'address'
  | 'postcode'
  | 'delivery_date'
  | 'deposit';

export const proceedGateFailures = (i: ProceedGateInput): ProceedGateCondition[] => {
  const out: ProceedGateCondition[] = [];
  if (!i.hasCustomerName) out.push('customer_name');
  if (!i.hasAddress) out.push('address');
  if (!i.hasPostcode) out.push('postcode');
  if (!i.hasDeliveryDate) out.push('delivery_date');
  if (!meetsDepositGate(i.paid, i.total, i.companyCode)) out.push('deposit');
  return out;
};

/** The money half of the gate above, on its own — for the aggregated save
 *  report, which names the deposit shortfall as its own fixable problem instead
 *  of failing the whole gate anonymously (so-save-problems).
 *
 *  THE ONE DEPOSIT RULE. It used to be two functions with two names
 *  (meetsProcessingDatePaymentGate for the date, the inline ratio above for
 *  Proceed) for one act, back when setting a date and proceeding were separate
 *  things. They are the same act — a Processing Date IS Proceed — so a second
 *  copy could only ever drift into a second threshold, which is exactly what
 *  happened before 2026-07-31.
 *
 *  `paid` / `total` must share a unit (whole-MYR on the POS, centi on the server)
 *  — only their ratio is used. Free order (total ≤ 0, e.g. a Free Item Campaign
 *  giveaway): nothing to collect, so the gate is vacuously met — and that shape
 *  also avoids the 0/0 = NaN a `total > 0` guard would need. */
export const meetsDepositGate = (
  paid: number,
  total: number,
  companyCode?: CompanyCode | string | null,
): boolean => total <= 0 || paid / total >= processingDateThresholdFor(companyCode);

export const PROCEED_NEEDS_DATE = {
  error: 'proceed_needs_processing_date',
  reason: 'Proceeding an order means setting its Processing Date, and this order has none. Set the date this order is released for ordering, then proceed.',
} as const;

export const PROCEED_DATE_UNREADABLE = {
  error: 'proceed_needs_processing_date',
  reason: 'The Processing Date sent with this proceed is not a calendar date (expected YYYY-MM-DD). A wrong date releases the order for ordering on the wrong day, so nothing was changed.',
} as const;

export type ProceedDateInput = {
  supplied?: string | null;
  stored?: string | null;
};

export type ProceedDateResolution =
  | { ok: true; date: string; write: boolean }
  | { ok: false; refusal: typeof PROCEED_NEEDS_DATE | typeof PROCEED_DATE_UNREADABLE };

const ymdOrNull = (v?: string | null): string | null => {
  const ymd = String(v ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : null;
};

/** Which Processing Date a proceed proceeds WITH, or why it cannot.
 *
 *  A date already on the order WINS over one in the request, and is never
 *  rewritten: that order is already proceeded by the owner's rule, so moving its
 *  date is a reschedule — a different act, owned by the header PATCH because
 *  that is where the processing lock and the full save gate live. Proceeding
 *  must not become the road around them. */
export const resolveProceedProcessingDate = (i: ProceedDateInput): ProceedDateResolution => {
  const stored = ymdOrNull(i.stored);
  if (stored) return { ok: true, date: stored, write: false };
  const raw = String(i.supplied ?? '').trim();
  if (!raw) return { ok: false, refusal: PROCEED_NEEDS_DATE };
  const supplied = ymdOrNull(raw);
  return supplied
    ? { ok: true, date: supplied, write: true }
    : { ok: false, refusal: PROCEED_DATE_UNREADABLE };
};

export type CompanyCode = 'HOUZS' | '2990';

/** The deposit fraction THIS company requires before a Processing Date may be set.
 *
 *  Owner 2026-07-31, stated plainly: **Houzs 30%, 2990 50%** — and the Processing
 *  Date IS the Proceed signal, so one rule governs both.
 *
 *  Until now the split existed ONLY in prose. PROCESSING_DATE_PAID_THRESHOLD was
 *  documented as the Houzs number and PROCEED_PAID_THRESHOLD as "a 2990 rule",
 *  while `grep -c company` on this file returned ZERO: both constants were applied
 *  to every company, so a 2990 order was gated at the Houzs 30%. That is what the
 *  owner hit on 2026-07-31 — a 2990 SO refused with "Deposit RM 0 of RM 1,663
 *  needed (30%)" where the 2990 rule is 50%.
 *
 *  UNKNOWN COMPANY FALLS BACK TO THE LOOSER 30%, deliberately. A future company
 *  code, or a caller that has not been threaded through yet, must not silently
 *  start refusing orders — that failure is invisible until someone cannot save.
 *  Under-gating is recoverable (the money still has to be collected before
 *  delivery); over-gating blocks the shop floor with no signal.
 *
 *  MEASURED BEFORE SHIPPING (check-processing-date-gate-impact.mjs on prod,
 *  2026-07-31): of 63 live SOs carrying a Processing Date, 51 are 2990 and 12 are
 *  HOUZS, and moving 2990 to 50% newly refuses **ZERO** of them — no 2990 order
 *  sits in the 30-49% band. This change is a rule correction with no blast radius,
 *  which is exactly why it ships alone. */
export const processingDateThresholdFor = (companyCode?: CompanyCode | string | null): number =>
  String(companyCode ?? '').trim().toUpperCase() === '2990'
    ? PROCEED_PAID_THRESHOLD
    : PROCESSING_DATE_PAID_THRESHOLD;

export const pieceCount = (_orderItems: unknown[]): number => {
  throw new Error('pieceCount: not yet implemented (Phase 3)');
};
