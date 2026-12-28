// ----------------------------------------------------------------------------
// so-outstanding — WHAT A SALES ORDER STILL OWES, computed in ONE place.
//
// WHY THIS FILE EXISTS. This repo's recurring write-back defect is a fact the
// ERP keeps in two columns where the reader picks the wrong one — it has cost
// three incidents (`supplier_sku`, the stock location, the salesperson; see
// docs/autocount-writeback-golive-coe.md section 2). The outstanding balance is
// the same shape with THREE candidates, and the obvious one is the wrong one:
//
//   scm.mfg_sales_orders.balance_sen   NOT the balance. `recomputeTotals`
//       writes `balance_sen = local_total_sen = total_revenue_sen =
//       grandTotal` on every edit (mfg-sales-orders.ts), so it never reflects a
//       payment. It LOOKS right because the cutover really did land AutoCount's
//       UDF_BALANCE in it (check-migration-fidelity.mjs:95), and the first edit
//       of any order overwrote that with the gross total.
//   the view's balance_sen_live      local_total − SUM(payments). Right for
//       the SO list, the mobile list and delivery planning, and it MISSES the
//       legacy header deposit that never reached the ledger.
//   this function                      what the SO detail page and the
//       customer-facing print show, which is the number a human has actually
//       agreed with the customer.
//
// The rule itself is not new — it is `GET /mfg-sales-orders/:docNo`'s, lifted
// out so the write-back cannot compute a different one. A second
// implementation of a money rule is how the two worlds disagree quietly.
// ----------------------------------------------------------------------------

export interface SoPaidInputs {
  totalRevenueSen: number;
  headerDepositSen: number;
  ledgerPaidSen: number;
  depositInLedger: boolean;
  /**
   * Receipts taken on this order's live invoices (soInvoiceReceiptsSen). Money
   * paid on an instalment invoice is paid on the order (click sweep F31, 21 Nov
   * 2026). Required, not optional: leaving it out silently drops that money.
   */
  invoiceReceiptsSen: number;
}

export interface SoBalanceInputs extends SoPaidInputs {
  localTotalSen: number;
}

export function soDisplayTotalSen(a: SoBalanceInputs): number {
  return a.totalRevenueSen > 0 ? a.totalRevenueSen : a.localTotalSen;
}

export function signedBalanceSen(
  totalSen: number | null | undefined,
  paidSen: number | null | undefined,
): number {
  const n = (v: number | null | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : 0;
  return n(totalSen) - n(paidSen);
}

/**
 * Everything received on this order, in sen.
 *
 * The header deposit is added ONLY when the ledger does not already carry it as
 * an `is_deposit` row. Since the SO create path writes the deposit as a ledger
 * row (and history was backfilled), adding the header column on top would
 * DOUBLE COUNT every modern order; leaving it out entirely would under-count
 * the legacy ones. The `is_deposit` marker is what tells the two worlds apart.
 *
 * `scm.mfg_sales_orders.paid_sen` is deliberately not an input: it is
 * deprecated, no writer maintains it, and it is 0 on any order paid through the
 * payment drawer.
 */
export function soOrderPaidSen(a: SoPaidInputs): number {
  return (a.depositInLedger ? 0 : a.headerDepositSen) + a.ledgerPaidSen;
}

/**
 * Everything paid on this order: what was taken on the order (soOrderPaidSen)
 * plus what was taken on its invoices. THE rule for "paid on this SO" — the SO
 * page, lists, PDF, project pages and the renovation schedule all read it.
 *
 * Not double counted: the ERP never copies an order payment onto an invoice
 * (the invoice shows the order's deposit applied, si-order-deposit.ts), so the
 * two sets of receipts are different money.
 */
export function soPaidSen(a: SoPaidInputs): number {
  return soOrderPaidSen(a) + Math.max(0, a.invoiceReceiptsSen || 0);
}

export interface SoInvoiceReceiptRow { status: string | null; total_sen: number | string | null; paid_sen: number | string | null }

/**
 * Receipts on the order's invoices that count as paid on the order: live ones
 * only (a cancelled invoice's receipts became customer credit, which counts when
 * it is applied to another invoice), each capped at the invoice's total (the
 * excess of an overpayment is customer credit too, booked once where it lands).
 */
export function soInvoiceReceiptsSen(rows: readonly SoInvoiceReceiptRow[]): number {
  let sen = 0;
  for (const r of rows) {
    const st = String(r.status ?? '').toUpperCase();
    if (st === 'CANCELLED' || st === 'DRAFT') continue;
    const total = Number(r.total_sen ?? 0);
    const paid = Number(r.paid_sen ?? 0);
    if (paid > 0) sen += Math.min(paid, Math.max(0, total));
  }
  return sen;
}

/**
 * What the order still owes, in sen. Never negative — an overpayment is a
 * credit, and AutoCount's own UDF_BALANCE is not where a credit belongs.
 *
 * THIS IS THE WRITE-BACK'S RULE, not the screen's. Keep it clamped: it feeds
 * `readSoOutstandingSen` → AutoCount `UDF_BALANCE`, a licensed ledger the ERP
 * must not push a negative into. The SCREEN wants the signed number and calls
 * `soBalanceSen` below — that split is the whole point of having two names.
 */
export function soOutstandingSen(a: SoPaidInputs): number {
  return Math.max(0, a.totalRevenueSen - soPaidSen(a));
}

/**
 * The SIGNED balance for a HUMAN — negative means over-collected, and the UI
 * paints that red (owner 2026-08-16: 「需要可以超收 negative 边红色」).
 *
 * IT SUBTRACTS FROM `soDisplayTotalSen`, NOT FROM `total_revenue_sen`, and that
 * is the whole of this function's history. `total_revenue_sen` is 0 on 2,687 of
 * production's 2,824 live orders — every AutoCount-imported one, where the real
 * figure sits in `local_total_sen` and `recomputeTotals` has never run
 * (probe-so-overpay, run 31938735652). Reading only that column, this answered
 * 0 for all of them, and `GET /:docNo` stamps its answer over the header's own
 * `balance_sen`, so a partly-paid migrated order showed the customer's whole
 * outstanding amount as SETTLED — Total 3,200, Paid 1,600, Balance 0.00 on the
 * owner's phone, while the SO LIST beside it read `balance_sen_live` and said
 * 1,600. Trace:
 * `docs/bugs/0723-the-sales-order-detail-showed-a-paid-up-balance-of-0-on-ever.md`
 *
 * THE FALLBACK IS NOT A GUESS: the cutover importer wrote the ledger row as
 * `paid = total − UDF_BALANCE` against the same `local_total_sen` it stored, so
 * `local_total_sen − paid` reproduces AutoCount's own outstanding figure by
 * construction (`import-ac-outstanding-so.mjs`, and the note on
 * `readSoOutstandingSen`). It cannot mass-produce the red screen the old guard
 * was protecting against either — that subtraction is `min(total, UDF_BALANCE)`,
 * which is negative only where AutoCount itself recorded an over-collection.
 *
 * THE GUARD THAT STAYS: an order with NO total in EITHER column answers 0. A
 * zero total is "unknown", not "owes nothing", and a bare subtraction there
 * would paint money that was never over-collected a large angry red.
 */
export function soBalanceSen(a: SoBalanceInputs): number {
  const total = soDisplayTotalSen(a);
  if (!(total > 0)) return 0;
  return signedBalanceSen(total, soPaidSen(a));
}

/**
 * The header numbers this rule needs, off a raw `mfg_sales_orders` row.
 *
 * Here rather than at the call site so the COLUMN NAMES live beside the rule
 * that uses them — the whole failure mode is a reader picking `balance_sen`,
 * and that is a decision about which column, not about arithmetic. An absent or
 * non-numeric value reads as 0, which is what the SO detail page has always
 * done; the write-back's own reader refuses the document instead, because a
 * screen showing 0 and a ledger asserting 0 are different acts.
 *
 * A CALLER FEEDING `soBalanceSen` MUST SELECT `local_total_sen`. Omitted from
 * the select it reads as 0 here, which puts a migrated order back on the only
 * total it does not have. `HEADER` in `routes/mfg-sales-orders.ts` carries it;
 * the callers that take only `soPaidSen` off this (reports.ts, si-order-deposit)
 * are unaffected either way.
 */
export function soPaidInputsOf(
  header: Record<string, unknown> | null | undefined,
  ledgerPaidSen: number,
  depositInLedger: boolean,
  invoiceReceiptsSen: number,
): SoBalanceInputs {
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    totalRevenueSen: num(header?.total_revenue_sen),
    localTotalSen: num(header?.local_total_sen),
    headerDepositSen: num(header?.deposit_sen),
    ledgerPaidSen,
    depositInLedger,
    invoiceReceiptsSen,
  };
}
