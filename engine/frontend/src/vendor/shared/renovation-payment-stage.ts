/* Which payment a renovation project is at: ONE rule for the project list's Payment pill (the board,
   services/renovation/betaBoard.ts paymentLabel) and the project page's Payments card (frontend
   pages/renovation-beta/renovationBetaModel.ts paymentCard). Walk W2-15, 26 Dec 2026: for one project the list said
   "Pending 2nd payment - RM 1,525.00 to collect" while the page showed the 1st payment recorded and waiting for finance
   to confirm it; the board skipped a payment that was recorded, the page did not.

   Mirrored byte-for-byte at frontend/src/vendor/shared/renovation-payment-stage.ts;
   renovation-shared.canonical.test.ts enforces it. No money is worked out here: the amounts and the step money
   (received / recorded) come from services/renovation/beta.ts paymentsOf. */

/** One instalment's money as both screens have it. `stepMoney`: received = paid but for under RM 1 (the step moves on);
 *  recorded = covered by money on the sales order that finance has not confirmed yet. */
export interface InstalmentMoney {
  status: 'paid' | 'billed' | 'not_billed';
  stageCode: string | null;
  stepMoney?: 'received' | 'recorded' | null;
  waitingSen?: number;
  billedBeforeGoLive?: boolean;
}
export interface StageInstalment extends InstalmentMoney { seq: number }

/** paid; short = paid but for under RM 1; awaiting_finance = the money is recorded on the sales order and finance has
 *  not confirmed it; billed = a bill waits for the customer's money; not_billed = no bill yet. */
export type InstalmentState = 'paid' | 'short' | 'awaiting_finance' | 'billed' | 'not_billed';

export function instalmentState(i: InstalmentMoney): InstalmentState {
  if (i.status === 'paid') return 'paid';
  if (i.stepMoney === 'received') return 'short';
  if (i.stepMoney === 'recorded') return 'awaiting_finance';
  if (i.billedBeforeGoLive) return i.status;
  /* Design opens once its payment is recorded (chew, 18 Dec 2026), so part of it recorded waits on finance too. */
  if (i.stageCode === 'design' && (i.waitingSen ?? 0) > 0) return 'awaiting_finance';
  return i.status;
}

export type PaymentStage =
  | { state: 'fully_paid' }
  | { state: 'awaiting_finance' | 'billed'; seq: number }
  | { state: 'counted'; paid: number; of: number };

/** The payment the project is at: the first one, in order, neither paid nor short by under RM 1. null = no instalments. */
export function paymentStage(instalments: readonly StageInstalment[]): PaymentStage | null {
  if (instalments.length === 0) return null;
  const rows = [...instalments].sort((a, b) => a.seq - b.seq);
  const paid = rows.filter((i) => i.status === 'paid').length;
  if (paid === rows.length) return { state: 'fully_paid' };
  for (const i of rows) {
    const s = instalmentState(i);
    if (s === 'paid' || s === 'short') continue;
    if (s === 'awaiting_finance' || s === 'billed') return { state: s, seq: i.seq };
    break;
  }
  return { state: 'counted', paid, of: rows.length };
}

/** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st. */
export function ordinalOf(n: number): string {
  const r100 = n % 100;
  if (r100 >= 11 && r100 <= 13) return `${n}th`;
  const suffix = ({ 1: 'st', 2: 'nd', 3: 'rd' } as Readonly<Record<number, string | undefined>>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** "Fully paid", "1st payment awaiting finance", "Pending 2nd payment" (a bill waits for money), "1 of 4 paid". */
export function paymentStageLabel(stage: PaymentStage): string {
  switch (stage.state) {
    case 'fully_paid': return 'Fully paid';
    case 'awaiting_finance': return `${ordinalOf(stage.seq)} payment awaiting finance`;
    case 'billed': return `Pending ${ordinalOf(stage.seq)} payment`;
    case 'counted': return `${stage.paid} of ${stage.of} paid`;
  }
}
