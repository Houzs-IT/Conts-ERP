import { isFinanceViewer, isSalesDirectorUser } from '../../services/pmsAccess';
import { signedBalanceSen } from '../shared/so-outstanding';
import type { AuthUser } from '../../services/auth';

// ── Stage ────────────────────────────────────────────────────────────────────
// 'pnl' is the exhibition P&L view (revenue - three-way fulfillment cost -
// project_cost_rates overhead = net profit). It is management-only, like do /
// invoice, and additionally REQUIRES a fair (project) so the per-brand rate card
// resolves to exactly one row.
export type FairStage = 'so' | 'do' | 'invoice' | 'pnl';
export const FAIR_STAGES: readonly FairStage[] = ['so', 'do', 'invoice', 'pnl'];

export function parseStage(raw: string | null | undefined): FairStage | null {
  const s = (raw ?? '').trim().toLowerCase();
  return (FAIR_STAGES as readonly string[]).includes(s) ? (s as FairStage) : null;
}

// ── PERMISSION (owner-ruled 2026-07-19) ──────────────────────────────────────
//
// Three tiers, enforced PER STAGE:
//   * Ordinary salespeople  → NO access (403 on every stage).
//   * Sales Director        → stage=so ONLY (403 on do + invoice).
//   * Management ("we")     → ALL stages.
//
// MANAGEMENT is deliberately NOT `canViewScmFinance` / isFinanceViewer as-is:
// isFinanceViewer's DIRECTOR cohort is {`*` owner/IT, Super Admin, Sales
// Director, Finance Manager} — it COUNTS a Sales Director. Using it raw for the
// DO/Invoice gate would hand a Sales Director the two stages the owner reserved
// for management. So management = "a finance-viewer who is NOT a Sales Director"
// = {`*` owner/IT, Super Admin, Finance Manager} — exactly owner / Super Admin /
// Finance. Sales Director is identified by the shared EXACT-name
// isSalesDirectorUser (pmsAccess), never a \b substring regex — a free-text
// rename must not slide into the director tier (see pmsAccess docblock).
//
// Both predicates FAIL CLOSED: isFinanceViewer(null)/isSalesDirectorUser(null)
// are false, so a caller with no resolved identity is refused, never admitted.

/** MANAGEMENT tier = finance-viewer AND NOT a Sales Director. Resolves to
 *  {`*` owner/IT, Super Admin, Finance Manager}. */
export function isFairManagement(user: AuthUser | null | undefined): boolean {
  return isFinanceViewer(user) && !isSalesDirectorUser(user);
}

export interface FairAccessResult {
  allowed: boolean;
  error?: string;
  tier: 'management' | 'sales_director' | 'none';
}

const DENY_ORDINARY =
  'The Sales Report is limited to management and the Sales Director. Ask an administrator if you need access.';
const DENY_SD_BEYOND_SO =
  'As Sales Director you can view the Sales Order stage of the Sales Report only. The Delivery, Invoice and P&L stages are limited to management.';

/**
 * The whole gate. `stage=so` is allowed for management OR the Sales Director;
 * `stage=do` / `stage=invoice` are allowed for management ONLY. Everyone else
 * is refused on every stage.
 */
export function fairReportAccess(stage: FairStage, user: AuthUser | null | undefined): FairAccessResult {
  const management = isFairManagement(user);
  const salesDirector = isSalesDirectorUser(user);
  const tier: FairAccessResult['tier'] = management ? 'management' : salesDirector ? 'sales_director' : 'none';

  if (stage === 'so') {
    if (management || salesDirector) return { allowed: true, tier };
    return { allowed: false, error: DENY_ORDINARY, tier };
  }
  if (management) return { allowed: true, tier };
  if (salesDirector) return { allowed: false, error: DENY_SD_BEYOND_SO, tier };
  return { allowed: false, error: DENY_ORDINARY, tier };
}

export type TenderLabel = 'Cash' | 'Merchant' | 'Installment' | 'Online';
export const TENDER_LABELS: readonly TenderLabel[] = ['Cash', 'Merchant', 'Installment', 'Online'];

export function tenderLabel(method: string | null | undefined): TenderLabel | null {
  switch ((method ?? '').trim().toLowerCase()) {
    case 'cash':        return 'Cash';
    case 'merchant':    return 'Merchant';
    case 'installment': return 'Installment';
    case 'transfer':    return 'Online';
    default:            return null;
  }
}

export type PaymentRow = { method: string | null; amount_sen: number | null };

export type TenderSplit = { Cash: number; Merchant: number; Installment: number; Online: number };

export function emptyTenderSplit(): TenderSplit {
  return { Cash: 0, Merchant: 0, Installment: 0, Online: 0 };
}

export function depositByTender(payments: readonly PaymentRow[]): TenderSplit {
  const out = emptyTenderSplit();
  for (const p of payments) {
    const label = tenderLabel(p.method);
    if (!label) continue;
    out[label] += Number(p.amount_sen ?? 0);
  }
  return out;
}

export function paymentMethodsUsed(payments: readonly PaymentRow[]): TenderLabel[] {
  const seen = new Set<TenderLabel>();
  for (const p of payments) {
    const label = tenderLabel(p.method);
    if (label) seen.add(label);
  }
  return TENDER_LABELS.filter((t) => seen.has(t));
}

const n = (v: number | null | undefined): number => Number(v ?? 0);

export function marginPct(revenueSen: number | null | undefined, costSen: number | null | undefined): number | null {
  const rev = n(revenueSen);
  if (rev === 0) return null;
  return ((rev - n(costSen)) / rev) * 100;
}

/**
 * below_deposit — the SO has taken (at most) its deposit and still has money
 * outstanding. No pre-existing "below deposit" helper exists in the codebase
 * (verified), so this is the definition of record: balance still owing AND the
 * ledger has collected no more than the agreed deposit. `paidSen` is the LIVE
 * ledger total (sum of mfg_sales_order_payments.amount_sen), not the possibly
 * stale mfg_sales_orders.paid_sen column.
 */
export function belowDeposit(o: {
  balanceSen: number | null | undefined;
  depositSen: number | null | undefined;
  paidSen: number | null | undefined;
}): boolean {
  return n(o.balanceSen) > 0 && n(o.paidSen) <= n(o.depositSen);
}

export interface FairSoInputs {
  local_total_sen: number | null;
  mattress_sofa_sen: number | null;
  bedframe_sen: number | null;
  accessories_sen: number | null;
  others_sen: number | null;
  service_sen: number | null;
  mattress_sofa_cost_sen: number | null;
  bedframe_cost_sen: number | null;
  accessories_cost_sen: number | null;
  others_cost_sen: number | null;
  service_cost_sen: number | null;
  total_cost_sen: number | null;
  deposit_sen: number | null;
}

export interface FairSoMoney {
  amount_sen: number;
  selling_sen: number;
  service_rev_sen: number;
  cost_by_category: {
    mattress_sofa_cost_sen: number;
    bedframe_cost_sen: number;
    accessories_cost_sen: number;
    others_cost_sen: number;
    service_cost_sen: number;
  };
  total_so_cost_sen: number;
  margin_pct: number | null;
}

/**
 * WHAT THE ORDER STILL OWES, for the Fair Report's Balance column.
 *
 * NOT `mfg_sales_orders.balance_sen`. That column is not a balance:
 * `recomputeTotals` writes `balance_sen = local_total_sen = total_revenue_sen =
 * grandTotal` on every edit, so it never reflects a payment — the reasoning is
 * written out in full in `scm/shared/so-outstanding.ts`, which exists because
 * this exact column keeps being read as the balance. Measured on production
 * 2026-08-21 (`backend/scripts/check-report-money.mjs`, run 32466500870): 85 of
 * 103 live orders carried a `balance_sen` equal to their full order value while
 * the ledger held RM 238,652.50 of payments — RM 132,869.50 of it on the 51
 * CONFIRMED orders that ARE this report's row set.
 *
 * `paidSen` must come from `soPaidSen` (so-outstanding.ts), which owns the
 * legacy-deposit rule: the header `deposit_sen` counts only when the ledger has
 * no `is_deposit` row, or every modern order double-counts its deposit.
 *
 * It is subtracted from the SAME `amount_sen` this report prints, so the
 * Balance column always reconciles with the Amount column beside it. That is
 * the only reason this is not `soBalanceSen`: the two differ in which TOTAL
 * they choose, not in the arithmetic, which is why the subtraction itself is
 * `signedBalanceSen` in `scm/shared/so-outstanding.ts` and is not written out
 * twice. (Until 2026-09-08 they differed in substance too — `soBalanceSen`
 * answered 0 whenever `total_revenue_sen` was 0, and this docblock said so. It
 * now falls back to `local_total_sen`, so a migrated order's Balance agrees on
 * both surfaces.)
 * `docs/bugs/0723-the-sales-order-detail-showed-a-paid-up-balance-of-0-on-ever.md`
 *
 * Signed on purpose — an over-collected order reads negative, which the owner
 * asked to see rather than have clamped away.
 */
export function fairBalanceSen(amountSen: number | null | undefined, paidSen: number | null | undefined): number {
  return signedBalanceSen(amountSen, paidSen);
}

export function fairSoMoney(h: FairSoInputs): FairSoMoney {
  const selling =
    n(h.mattress_sofa_sen) + n(h.bedframe_sen) + n(h.accessories_sen) + n(h.others_sen);
  const serviceRev = n(h.service_sen);
  const amount = n(h.local_total_sen) || selling + serviceRev;
  const totalCost = n(h.total_cost_sen);
  return {
    amount_sen: amount,
    selling_sen: selling,
    service_rev_sen: serviceRev,
    cost_by_category: {
      mattress_sofa_cost_sen: n(h.mattress_sofa_cost_sen),
      bedframe_cost_sen: n(h.bedframe_cost_sen),
      accessories_cost_sen: n(h.accessories_cost_sen),
      others_cost_sen: n(h.others_cost_sen),
      service_cost_sen: n(h.service_cost_sen),
    },
    total_so_cost_sen: totalCost,
    margin_pct: marginPct(amount, totalCost),
  };
}

export type DoCostLine = {
  qty: number | null;
  unit_cost_sen: number | null;
  ship_cost_sen: number | null;
  item_group?: string | null;
};

const isServiceGroup = (g: string | null | undefined): boolean => (g ?? '').trim().toLowerCase() === 'service';

/** total_do_cost = Σ COALESCE(ship_cost_sen, unit_cost_sen) × qty over the
 *  DO's lines (reuse of the Fulfillment Costing ② rule, #800). Also reports the
 *  delivered qty and two flags the report shows as chips:
 *
 *  `is_legacy` — a STOCK line fell back to the order-time estimate because it
 *  carries no frozen ship cost (a DO written before mig 0143). Owner's Sales
 *  Report review 2026-08-31: this used to be set by ANY null, and the delivery
 *  fee line is null by nature, so 11 of 14 rows on screen wore the chip and the
 *  "pre-FIFO" KPI counted service lines. Service lines are now excluded from
 *  the verdict; their cost still sums exactly as before.
 *
 *  `has_zero_frozen` — a stock line froze at ZERO while its order-time estimate
 *  was non-zero: the ship-anyway fingerprint (goods left before any lot existed,
 *  so FIFO had nothing to consume — 2990-DO-2607-021). The zero is the truth and
 *  is NOT patched over; the flag exists so a naked 100% margin does not read as
 *  a free sale. A line that is genuinely free (no estimate either) is not
 *  flagged. */
export function doCostTotal(lines: readonly DoCostLine[]): {
  total_do_cost_sen: number; qty: number; is_legacy: boolean; has_zero_frozen: boolean;
} {
  let total = 0;
  let qty = 0;
  let legacy = false;
  let zeroFrozen = false;
  for (const l of lines) {
    const q = n(l.qty);
    qty += q;
    const service = isServiceGroup(l.item_group);
    const unit = l.ship_cost_sen != null ? n(l.ship_cost_sen) : n(l.unit_cost_sen);
    if (l.ship_cost_sen == null && !service) legacy = true;
    if (!service && l.ship_cost_sen != null && n(l.ship_cost_sen) === 0 && n(l.unit_cost_sen) > 0) zeroFrozen = true;
    total += unit * q;
  }
  return { total_do_cost_sen: total, qty, is_legacy: legacy, has_zero_frozen: zeroFrozen };
}

export type SiCostLine = { qty: number | null; unit_cost_sen: number | null; line_cost_sen: number | null };

export function siCostTotal(lines: readonly SiCostLine[]): number {
  let total = 0;
  for (const l of lines) {
    total += l.line_cost_sen != null ? n(l.line_cost_sen) : n(l.unit_cost_sen) * n(l.qty);
  }
  return total;
}

export interface FairSoSummary {
  orders: number;
  total_amount_sen: number;
  total_selling_sen: number;
  total_service_rev_sen: number;
  total_so_cost_sen: number;
  total_margin_sen: number;
  margin_pct: number | null;
  total_balance_sen: number;
  below_deposit_count: number;
  tender_totals: TenderSplit;
}

export function summarizeSo(
  rows: ReadonlyArray<{
    amount_sen: number;
    selling_sen: number;
    service_rev_sen: number;
    total_so_cost_sen: number;
    balance_sen: number;
    below_deposit: boolean;
    deposit_by_tender: TenderSplit;
  }>,
): FairSoSummary {
  const s: FairSoSummary = {
    orders: rows.length,
    total_amount_sen: 0,
    total_selling_sen: 0,
    total_service_rev_sen: 0,
    total_so_cost_sen: 0,
    total_margin_sen: 0,
    margin_pct: null,
    total_balance_sen: 0,
    below_deposit_count: 0,
    tender_totals: emptyTenderSplit(),
  };
  for (const r of rows) {
    s.total_amount_sen += r.amount_sen;
    s.total_selling_sen += r.selling_sen;
    s.total_service_rev_sen += r.service_rev_sen;
    s.total_so_cost_sen += r.total_so_cost_sen;
    s.total_balance_sen += r.balance_sen;
    if (r.below_deposit) s.below_deposit_count += 1;
    for (const t of TENDER_LABELS) s.tender_totals[t] += r.deposit_by_tender[t];
  }
  s.total_margin_sen = s.total_amount_sen - s.total_so_cost_sen;
  s.margin_pct = marginPct(s.total_amount_sen, s.total_so_cost_sen);
  return s;
}

export interface FairDoSummary {
  deliveries: number;
  total_so_cost_sen: number;
  total_do_cost_sen: number;
  cost_delta_sen: number;
  legacy_count: number;
}

export function summarizeDo(
  rows: ReadonlyArray<{ total_so_cost_sen: number; total_do_cost_sen: number; do_cost_is_legacy: boolean }>,
): FairDoSummary {
  const s: FairDoSummary = { deliveries: rows.length, total_so_cost_sen: 0, total_do_cost_sen: 0, cost_delta_sen: 0, legacy_count: 0 };
  for (const r of rows) {
    s.total_so_cost_sen += r.total_so_cost_sen;
    s.total_do_cost_sen += r.total_do_cost_sen;
    if (r.do_cost_is_legacy) s.legacy_count += 1;
  }
  s.cost_delta_sen = s.total_do_cost_sen - s.total_so_cost_sen;
  return s;
}

export interface FairInvoiceSummary {
  invoices: number;
  total_invoiced_sen: number;
  total_so_cost_sen: number;
  total_do_cost_sen: number;
  total_si_cost_sen: number;
  margin_pct: number | null;
}

export function summarizeInvoice(
  rows: ReadonlyArray<{ invoiced_sen: number; so_cost_sen: number; do_cost_sen: number; si_cost_sen: number }>,
): FairInvoiceSummary {
  const s: FairInvoiceSummary = { invoices: rows.length, total_invoiced_sen: 0, total_so_cost_sen: 0, total_do_cost_sen: 0, total_si_cost_sen: 0, margin_pct: null };
  for (const r of rows) {
    s.total_invoiced_sen += r.invoiced_sen;
    s.total_so_cost_sen += r.so_cost_sen;
    s.total_do_cost_sen += r.do_cost_sen;
    s.total_si_cost_sen += r.si_cost_sen;
  }
  s.margin_pct = marginPct(s.total_invoiced_sen, s.total_si_cost_sen);
  return s;
}

/** The per-brand cost-rate card (project_cost_rates, mig 063). Percentages are
 *  plain integers (14 == 14%). `boost_min_sales` is a RINGGIT threshold — the
 *  project_finance_lines.amount unit — NOT centi; convert before comparing. */
export interface FairCostRate {
  transport_pct: number;
  merchandise_pct: number;
  commission_normal_pct: number;
  commission_boost_pct: number | null;
  boost_min_gp_pct: number | null;
  boost_min_sales: number | null;
}

export interface FairOverheads {
  transport_sen: number;
  merchandise_sen: number;
  commission_sen: number;
  commission_pct: number;
  commission_is_boost: boolean;
  total_overhead_sen: number;
}

export function emptyOverheads(): FairOverheads {
  return { transport_sen: 0, merchandise_sen: 0, commission_sen: 0, commission_pct: 0, commission_is_boost: false, total_overhead_sen: 0 };
}

export function computeFairOverheads(input: { revenueSen: number; cogsSen: number; rate: FairCostRate | null }): FairOverheads {
  const rev = n(input.revenueSen);
  const rate = input.rate;
  if (!rate || rev <= 0) return emptyOverheads();

  const cogs = n(input.cogsSen);
  const gpPct = ((rev - cogs) / rev) * 100;
  const revenueRm = rev / 100;
  const gpGate = rate.boost_min_gp_pct == null || gpPct >= Number(rate.boost_min_gp_pct);
  const salesGate = rate.boost_min_sales == null || revenueRm >= Number(rate.boost_min_sales);
  const useBoost = rate.commission_boost_pct != null && gpGate && salesGate;
  const commissionPct = useBoost ? Number(rate.commission_boost_pct) : Number(rate.commission_normal_pct);

  const transport = Math.round((rev * Number(rate.transport_pct)) / 100);
  const merchandise = Math.round((rev * Number(rate.merchandise_pct)) / 100);
  const commission = Math.round((rev * commissionPct) / 100);
  return {
    transport_sen: transport,
    merchandise_sen: merchandise,
    commission_sen: commission,
    commission_pct: commissionPct,
    commission_is_boost: useBoost,
    total_overhead_sen: transport + merchandise + commission,
  };
}

export type PnlCostStage = 'so' | 'do' | 'invoice';

export interface FairPnlLineInput {
  amount_sen: number | null;
  so_cost_sen: number | null;
  do_cost_sen: number | null;
  si_cost_sen: number | null;
}

export interface FairPnlLineCost {
  effective_cost_sen: number;
  effective_cost_stage: PnlCostStage;
  gross_profit_sen: number;
  margin_pct: number | null;
}

/**
 * The COGS of one order: the most-PROGRESSED booked cost wins. A landed SI cost
 * is the truest figure, then the DO ship-time cost, then the SO category cost as
 * the always-present committed estimate. `null` do/si means that stage has not
 * happened for this order — NOT a zero cost — so it is skipped, never treated as
 * 0 (a 0 COGS would read as pure profit).
 */
export function fairPnlLineCost(i: FairPnlLineInput): FairPnlLineCost {
  const chosen =
    i.si_cost_sen != null ? { c: n(i.si_cost_sen), s: 'invoice' as const } :
    i.do_cost_sen != null ? { c: n(i.do_cost_sen), s: 'do' as const } :
                              { c: n(i.so_cost_sen), s: 'so' as const };
  const revenue = n(i.amount_sen);
  return {
    effective_cost_sen: chosen.c,
    effective_cost_stage: chosen.s,
    gross_profit_sen: revenue - chosen.c,
    margin_pct: marginPct(revenue, chosen.c),
  };
}

export interface FairPnlSummaryRow {
  amount_sen: number;
  selling_sen: number;
  service_rev_sen: number;
  so_cost_sen: number;
  do_cost_sen: number | null;
  si_cost_sen: number | null;
  effective_cost_sen: number;
}

export interface FairPnlSummary {
  orders: number;
  delivered_orders: number;
  invoiced_orders: number;
  total_revenue_sen: number;
  total_product_rev_sen: number;
  total_service_rev_sen: number;
  total_so_cost_sen: number;
  total_do_cost_sen: number;
  total_si_cost_sen: number;
  total_cogs_sen: number;
  gross_profit_sen: number;
  gross_margin_pct: number | null;
  overheads: FairOverheads;
  net_profit_sen: number;
  net_margin_pct: number | null;
}

export function summarizeFairPnl(rows: readonly FairPnlSummaryRow[], rate: FairCostRate | null): FairPnlSummary {
  const s: FairPnlSummary = {
    orders: rows.length,
    delivered_orders: 0,
    invoiced_orders: 0,
    total_revenue_sen: 0,
    total_product_rev_sen: 0,
    total_service_rev_sen: 0,
    total_so_cost_sen: 0,
    total_do_cost_sen: 0,
    total_si_cost_sen: 0,
    total_cogs_sen: 0,
    gross_profit_sen: 0,
    gross_margin_pct: null,
    overheads: emptyOverheads(),
    net_profit_sen: 0,
    net_margin_pct: null,
  };
  for (const r of rows) {
    s.total_revenue_sen += n(r.amount_sen);
    s.total_product_rev_sen += n(r.selling_sen);
    s.total_service_rev_sen += n(r.service_rev_sen);
    s.total_so_cost_sen += n(r.so_cost_sen);
    if (r.do_cost_sen != null) { s.total_do_cost_sen += n(r.do_cost_sen); s.delivered_orders += 1; }
    if (r.si_cost_sen != null) { s.total_si_cost_sen += n(r.si_cost_sen); s.invoiced_orders += 1; }
    s.total_cogs_sen += n(r.effective_cost_sen);
  }
  s.gross_profit_sen = s.total_revenue_sen - s.total_cogs_sen;
  s.gross_margin_pct = marginPct(s.total_revenue_sen, s.total_cogs_sen);
  s.overheads = computeFairOverheads({ revenueSen: s.total_revenue_sen, cogsSen: s.total_cogs_sen, rate });
  s.net_profit_sen = s.gross_profit_sen - s.overheads.total_overhead_sen;
  s.net_margin_pct = s.total_revenue_sen === 0 ? null : (s.net_profit_sen / s.total_revenue_sen) * 100;
  return s;
}

export interface FairFilters {
  venue?: string | null;
  state?: string | null;
  project?: number | null;
  branding?: string | null;
  salesperson?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  month?: string | null;
}

export function resolveDateWindow(f: Pick<FairFilters, 'month' | 'dateFrom' | 'dateTo'>): { from: string | null; to: string | null } {
  let from = f.dateFrom && f.dateFrom.trim() ? f.dateFrom.trim() : null;
  let to = f.dateTo && f.dateTo.trim() ? f.dateTo.trim() : null;
  const m = (f.month ?? '').trim();
  if (/^\d{4}-\d{2}$/.test(m)) {
    const [y, mo] = m.split('-').map(Number);
    const first = `${m}-01`;
    const lastDate = new Date(Date.UTC(y, mo, 0));
    const last = `${m}-${String(lastDate.getUTCDate()).padStart(2, '0')}`;
    from = from && from > first ? from : first;
    to = to && to < last ? to : last;
  }
  return { from, to };
}
