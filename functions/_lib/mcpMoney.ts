/**
 * AI Connector: which fields of an action are money, and in what unit (drill, 25 Dec 2026). Every route takes whole
 * sen, the AI was not told, and "charge RM120" could be saved as RM 1.20 with a card that only said 120. The list is
 * per action, each field checked against its own route: a name alone does not tell (a percent, a count and a price can
 * share one). A key ending in Sen says its unit itself and needs no entry. What is sent never changes: only what the
 * person is shown.
 *
 * A path: keys joined by dots, lists passed through, * for any key. src/lib/mcpMoney.test.mjs fails when an offered
 * action has a money-looking field that is neither here nor in its own list of checked non-money fields.
 */
import { fieldLabel, rmText } from './mcpWords';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

const PRICE_ROWS = ['ownerPrice', 'internalCost', 'guestPrice'].map(k => `prices.rows.${k}`);
export const MONEY: Readonly<Record<string, readonly string[]>> = {
  housekeeping_prices_set: ['rows.internalCost', 'rows.externalCharge'],
  housekeeping_tasks_create: ['amount', 'cleanerPay'],
  cleaning_job_update: ['amount'],
  housekeeping_unit_prices_set: ['internalCost', 'externalCharge', 'guestCharge'],
  expenses_create: ['amount'],
  expenses_update: ['amount'],
  expenses_utilities_bills_update: ['amount', 'ownerPart'],
  finance_unit_pnl_limits_set: ['lines.*.perNightMax'],
  statements_adjust: ['amount'],
  rates_bulk: ['baseRate', 'weekendRate', 'lines.baseRate', 'lines.weekendRate'],
  maintenance_issues_create: ['quotedAmount', 'contractorAmount', 'items.ownerPrice', 'items.internalCost'],
  maintenance_job_update: ['quotedAmount', 'contractorAmount'],
  maintenance_issues_approve: ['quotedAmount'],
  maintenance_issues_complete: ['finalAmount'],
  maintenance_skus_create: ['defaultPrice'],
  maintenance_skus_update: ['defaultPrice'],
  maintenance_task_types_create: ['price.deptCharge', 'price.techPay'],
  maintenance_task_types_prices_set: ['deptCharge', 'techPay'],
  operations_job_invoices_create: ['amount'],
  operations_service_prices_create: PRICE_ROWS,
  operations_service_prices_prices: [...PRICE_ROWS, 'rows.ownerPrice', 'rows.internalCost', 'rows.guestPrice'],
  contracts_create: ['grrAmount'],
  contracts_update: ['grrAmount'],
  owners_adjustments_create: ['amount'],
  owners_adjustments_update: ['monthly'],
  owners_notify: ['revenueAtRisk'],
  reservations_create: ['grossBookingValue'],
  reservations_amount_update: ['grossBookingValue'],
  reservations_dates_update: ['grossBookingValue'],
  reservations_late_checkout_create: ['amount'],
  reservations_payments_create: ['amount'],
  reservations_import: ['rows.grossBookingValue'],
  inventory_create: ['purchaseCost'],
  lettings_create: ['monthlyRent', 'agentFee'],
  lettings_update: ['monthlyRent', 'agentFee'],
  units_create: ['passKeyFee', 'cleaningPrice', 'deepCleaningPrice', 'expenses.amount'],
  units_update: ['passKeyFee', 'cleaningPrice', 'deepCleaningPrice', 'expenses.amount'],
};

const sameKey = (want: string, have: string) => want === '*' || want === have;
const rest = (paths: readonly string[][], key: string) => paths.filter(p => p.length && sameKey(p[0], key)).map(p => p.slice(1));
const amountOf = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);

/** 12000 -> "RM 120.00". */
export const rmOf = (sen: number): string => rmText(sen);

/** Stored columns that hold sen (migrations-pg), for the records a trial run lists; so does any ending in _sen. A column
 *  that can hold something else (rate, share, total) is left as it is stored. */
const SEN_COLUMNS = new Set(['amount', 'final_amount', 'quoted_amount', 'contractor_amount', 'payout_amount', 'net_payout', 'management_fee', 'expenses_total', 'adjustments_total', 'collected_revenue', 'room_revenue', 'gross_booking_value', 'channel_fee', 'guest_cleaning_fee', 'cleaning_fee', 'service_fee', 'agent_fee', 'pass_key_fee', 'fast_pay_fee', 'payment_processing_fee', 'sst_amount', 'tourism_tax', 'ota_tax', 'remitted_tax', 'deposit_amount', 'rent_out_amount', 'rent_out_deposit', 'monthly_rent', 'fixed_rent', 'grr_amount', 'operator_share', 'pool_balance', 'internal_cost', 'external_charge', 'guest_price', 'owner_price', 'default_price', 'purchase_cost', 'cleaner_pay', 'tech_pay', 'dept_charge', 'base_rate', 'weekday_rate', 'weekend_rate', 'holiday_rate']);
export const columnRm = (column: string, v: unknown): unknown => (typeof v === 'number' && (column.endsWith('_sen') || SEN_COLUMNS.has(column)) ? rmOf(v) : v);

/** Visits every money value; `at` gives its path in words and what replaces it. */
function walk(v: unknown, paths: readonly string[][], here: boolean, name: string, at: (n: number, name: string) => unknown): unknown {
  if (Array.isArray(v)) return v.map(x => walk(x, paths, here, name, at));
  if (isObj(v)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => {
      const next = rest(paths, k);
      return [k, walk(x, next, next.some(p => !p.length) || /[a-z]Sen$/.test(k), name ? `${name}.${k}` : k, at)];
    }));
  }
  const n = here ? amountOf(v) : null;
  return n === null ? v : at(n, name);
}
const split = (entryId: string): string[][] => (MONEY[entryId] ?? []).map(p => p.split('.'));

/** The body, or one field of it, with every amount written as RM for a card. */
export const withRm = (entryId: string, body: unknown): unknown => walk(body, split(entryId), false, '', n => rmOf(n));
export const fieldWithRm = (entryId: string, key: string, value: unknown): unknown => (withRm(entryId, { [key]: value }) as Obj)[key];

/** An amount that is not whole sen is ringgit sent by mistake (120.50): some routes would round it. Null when fine. */
export function moneyRefusal(entryId: string, body: unknown): string | null {
  let bad: string | null = null;
  walk(body, split(entryId), false, '', (n, name) => { if (!Number.isInteger(n)) bad ??= `${fieldLabel(name)} must be sent in sen (RM 120.50 is 12050), so ${n} cannot be right.`; return n; });
  return bad;
}

/** The money fields of an action, for list_write_actions. */
export const moneyFields = (e: { id: string; body: readonly string[] | string }): string[] =>
  [...(Array.isArray(e.body) ? e.body.filter((k: string) => /[a-z]Sen$/.test(k)) : []), ...(MONEY[e.id] ?? [])];
export const MONEY_NOTE = 'Fields under moneyInSen are whole sen: RM 120 is sent as 12000, RM 120.50 as 12050. So is any field ending in Sen. The summary shows each as RM: check it against what the person said.';
