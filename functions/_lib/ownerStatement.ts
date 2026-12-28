/** Owner statements, computed the way the owner workbook computes them (整体报告 / OWNER PAYOUT / 分成 / 水池).
 *  Owner ruling, Oct 2026: statements follow the workbook exactly. For one unit and one month:
 *
 *    Hospitality income   every stay split by night into the month (revenue.ts), on what the booking site paid out
 *                         (collected revenue, the workbook's 金额 Amount), or, where payments are recorded against the booking
 *                         (booking_payments), by each payment: a monthly instalment over the nights it covers (stayParts).
 *                         From Oct 2026 (NET_INCOME_FROM): the host payout the calendar shows instead, booking value
 *                         less the booking site's fee, whether or not the payout has been recorded.
 *                         Occupancy = booked nights / days in month.
 *  - Expense deduction    cleaning (basic and deep, per session), electricity, water, Wi-Fi, Indah Water, additional
 *                         deductions (repairs and other owner-charged costs), and, when the unit's contract says so,
 *                         miscellaneous charges of RM 100 a month scaled by occupancy (RM 96.67 at 96.67%).
 *  = Net income
 *    then the contract:
 *    - share (profit share 75/20/5, or a management fee "15% To Operator"): the owner gets OWNER% of the net
 *      income; the rest is the operator's (management and agent). Package D: the owner gets at least the monthly
 *      minimum guarantee (prorated by the days it applies); what the company adds to reach it is a top-up.
 *    - fixed rent (GRR): the owner gets the monthly rent; the income and costs are the company's.
 *    - long-term let (revenue model long_term, no bookings): the income is the tenant's monthly rent, prorated by the
 *      tenancy days in the month; owner-paid costs come off it, and the management fee is a percentage of the rent.
 *    - listing management let by the month (rent_collected_by on the contract, 0527; src/lib/managedRent.ts), from Nov
 *      2026 (MANAGED_RENT_FROM). We collect the rent: the income is the rent, less the costs the owner bears (not the
 *      bills the tenant pays) and our fee. The owner collects it: the income is our fee alone and the owner gets nothing.
 *    - yearly guarantee (PS YGRR, management_yearly_guarantee; staff sheet, 17 Oct 2026): a share every month as above,
 *      with no monthly minimum. The guarantee is for each contract year (12 months from the contract's start month).
 *      On the statement of the year's last month (or the contract's end month, when it ends earlier, with the
 *      guarantee prorated by the months it ran), the owner's shares for the year are added up; if they come to less
 *      than the guarantee, the company tops up the difference on that statement. The earlier months' shares are worked
 *      out again by this engine (withYearToDate), the same way the year-to-date page shows them.
 *    - master lease: the company rents the unit from the owner. There is no owner statement; the rent is a company
 *      cost (units/detail.ts shows it). Owner credits and charges on such a unit still reach the owner.
 *  Only expenses paid by the owner (expenses.charge_to = 'owner', "Paid by: Owner" on screen) are deducted; the
 *  company's, a tenant's or a guest's never reach the statement.
 *  = Payout before O2 adjustment
 *  + Owner adjustments (O2): credits and charges after the split, e.g. "MAINTENANCE FEE SEPT 26".
 *  = Net payout to owner
 *
 *  Rounding: as on the owner's printed report. Income and each deduction are rounded to the sen (income from the
 *  exact night split, miscellaneous charges from the exact occupancy); net income = income - deductions; the owner's
 *  share = net x OWNER%, rounded; the operator's share is the rest. Every line on the page can be checked by hand
 *  and the statement adds up to the sen. */
import { prorate, nightsInWindow, daysInMonth, monthEndExclusive, NET_INCOME_FROM } from './revenue';
import { modelOf, isTenancy, type RevenueModel } from './revenueModel';
import { DEDUCTION_TERMS, type IncomeKind } from '../../src/lib/statementTerms';
import { MANAGED_RENT_FROM, isRentBy, tenantBillsOf, type RentBy, type TenantBill } from '../../src/lib/managedRent';
import type { StayPiece } from '../../src/lib/ownerOverall';
import { waitsForContract } from '../../src/lib/deductMonth';
import { isUtility } from './expenses';
import { COST_STAGES, costStageOf, type CostStage, type Stage } from './stageLocks';
import { byNights, movesReady } from './unitMoves';
import { contractYearOf, grrEarned, grrRows, shareOfPaid, addMonth as nextMonth, type ContractYear, type GrrMonth } from './grrTracker';

export type Query = <T = any>(sql: string, ...args: unknown[]) => Promise<T[]>;

/** Half away from zero, as the workbook (Google Sheets ROUND) shows money; immune to 2444.9255 being 2444.92549999. */
export const roundSen = (x: number) => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

export const DEDUCTIONS = DEDUCTION_TERMS;
export type DeductionCategory = typeof DEDUCTIONS[number][0];

export interface UnitRow {
  id: string; owner_id: string; owner_name: string; unit_number: string; unit_code: string | null; property_name: string; address: string | null;
  package: string | null; term: string | null; split_kind: string | null; split_value: number | null; unit_misc: number | null;
  contract_id: string | null; model: string | null; management_fee_pct: number | null; grr_amount: number | null;
  starts_on: string | null; ends_on: string | null; minimum_guarantee: number | null; guarantee_starts_on: string | null; guarantee_ends_on: string | null;
  contract_misc: number | null;
  /** 0093: the contract's revenue model (null = read from model / minimum guarantee / package), tenant, agent. */
  revenue_model?: string | null; tenant_name?: string | null; agent_fee_pct?: number | null;
  /** PS YGRR (0125): the guarantee for each contract year, sen. */
  minimum_guarantee_annual?: number | null;
  /** The staff's code for the contract (0125), null on older rows. */
  contract_code?: string | null;
  /** 0450c: 1 when the contract ended for good on its end date (not renewed), so no rent runs on after it. */
  not_renewed?: number | null;
  /** 0527, listing management: who collects the tenant's rent ('company', 'owner'; null: not let by the month) and the
   *  bills the tenant pays (a comma list). */
  rent_collected_by?: string | null; tenant_pays?: string | null;
  /** The months of such a unit whose income was locked before the rent was worked out here (their lock keeps no rent):
   *  they stay as they were locked (unitForMonth). Filled by loadInputs. */
  locked_without_rent?: string[];
  /** PS YGRR: what the owner has received before this month in the contract year (shares and top-ups, before O2),
   *  filled by withYearToDate (grrLastTotals). Absent: no top-up is worked out (the statement says so). */
  grr_last_total?: number;
  /** PS YGRR, from grr_units (0457), filled by withGrrUnits: the guarantee year's first day when it is not the
   *  contract's start (D-26-13), and for units that share one guarantee (the split pairs C-12-10 and C-30-10 A + B) the
   *  key, this unit's role and the others' rows. The lead (the first by id) carries the pair's guarantee, top-up and
   *  tracker, worked out on the pair's shares together (grr_partner_share: the others' shares this month); the others
   *  show their own share only. */
  grr_year_from?: string | null;
  grr_key?: string;
  grr_role?: 'lead' | 'member';
  grr_partners?: UnitRow[];
  grr_partner_share?: number;
  /** The others' net income and operator's share this month: the lead's operator share is the pair's rounded on the
   *  two nets together less the others' (finance's C-12-10 (A+B): 4,661.90 x 25% = 1,165.48), so the pair's share
   *  is finance's to the sen. */
  grr_partner_net?: number;
  grr_partner_operator?: number;
  /** The unit's other contracts (history), newest start first: used for a month before the current contract began. */
  history?: ContractRow[];
}
export interface ContractRow {
  id: string; unit_id: string; revenue_model: string | null; model: string | null; management_fee_pct: number | null; grr_amount: number | null;
  starts_on: string | null; ends_on: string | null; minimum_guarantee: number | null; guarantee_starts_on: string | null; guarantee_ends_on: string | null;
  misc_charges: number | null; tenant_name: string | null; agent_fee_pct: number | null; minimum_guarantee_annual?: number | null;
  not_renewed?: number | null; rent_collected_by?: string | null; tenant_pays?: string | null; contract_code?: string | null;
}
export interface StayRow {
  id: string; unit_id: string; check_in: string; check_out: string; collected_revenue: number; channel: string; external_ref: string | null; guest_name: string | null;
  /** The money the stay brought in, in pieces that each cover their own nights (stayParts). Absent: the whole stay
   *  at collected_revenue, as before booking_payments existed. */
  parts?: StayPart[];
  /** The host payout the calendar shows: booking value less the booking site's fee, never below 0. The income from
   *  NET_INCOME_FROM on (see stayIncomeParts). Absent when the caller did not load it. */
  host_payout?: number;
  /** Set on the part of a stay spent in this unit when the guest moved to another unit part way through
   *  (reservation_unit_moves, splitMovedStay): the row then holds only its own nights and their share of the money. */
  moved?: StayMoved;
}
export interface StayPart { check_in: string; check_out: string; amount: number }
/** A booking whose guest moved to another unit part way through (migration 0450h), as loadInputs reads it: the first
 *  night in the new unit, the unit left and the unit moved to (each with its building and number, for the drawer). */
export interface StayMoveRow {
  reservation_id: string; moved_on: string; from_unit_id: string; to_unit_id: string;
  from_property: string; from_number: string; to_property: string; to_number: string;
}
/** Where a moved stay's row came from: the move, the whole stay with the amount its income is split from, and this
 *  unit's nights and share of that amount. */
export interface StayMoved {
  movedOn: string; fromUnitId: string; toUnitId: string;
  fromProperty: string; fromNumber: string; toProperty: string; toNumber: string;
  stay: { checkIn: string; checkOut: string; nights: number; amount: number };
  nights: number; amount: number;
}
/** A unit's month whose income is locked (owner report close, migration 0302): the stays it was worked out from, as
 *  they were loaded when it was locked, and a long-term let's rent. The month is worked out from these instead of the
 *  live bookings, so its income never changes; a later change reaches the owner through functions/_lib/ownerLocks.ts. */
export interface FrozenIncome { stays: StayRow[]; rent: { tenancyDays: number; rentExact: number } | null }
/** What a cost lock (Cleaning, Utilities or Add. ded.; the deductions lock until 13 Nov 2026) keeps of a unit's month:
 *  the owner-charged costs it counted under that category, as loaded. */
export interface FrozenCosts { costs: CostRow[] }
/** What a misc lock keeps of a unit's month: its misc charge as it was, with the occupancy it came from. */
export interface FrozenMisc { misc: { amount: number; exact: number; occupancy: number } }
/** A unit-month's cost and misc locks, each with its owner_report_locks row. A category with no entry is open. */
export interface KeptDeductions {
  cleaning?: FrozenCosts & { lockId: string }; utilities?: FrozenCosts & { lockId: string }; additional?: FrozenCosts & { lockId: string };
  misc?: FrozenMisc & { lockId: string };
}
/** What an O2 lock keeps of a unit's month: the owner adjustments its statement took. */
export interface FrozenO2 { adjustments: AdjustmentRow[] }
/** An owner-charged expense. incurred_on is the bill's own date; deduct_month (YYYY-MM) the statement that takes it, a later
 *  month when the bill came after its own month was final (rolled: the line says so), or when it is from before the unit's
 *  contract (waitsForContract: not rolled here, as it is no late bill). */
export interface CostRow { id: string; unit_id: string; category: string; description: string; amount: number; incurred_on: string; deduct_month?: string; rolled?: boolean; reference: string | null; task_kind: string | null }
export interface AdjustmentRow { id: string; owner_id: string; unit_id: string | null; kind: string; amount: number; description: string; occurred_on: string; reference: string | null; state: string; statement_id: string | null }

export interface Terms {
  /** 'none': master lease, nothing to split (no statement unless there are owner credits or charges). */
  basis: 'share' | 'fixed_rent' | 'none'; source: 'contract' | 'unit' | 'default';
  model: RevenueModel; tenantName?: string | null; agentPct?: number | null;
  ownerPct: number | null; fixedRent: number; guarantee: number;
  activeFrom: string | null; activeTo: string | null; guaranteeFrom: string | null; guaranteeTo: string | null;
  miscCharges: boolean;
  /** PS YGRR only: the guarantee for each contract year, sen. */
  yearlyGuarantee?: number;
  /** The contract ended for good on activeTo (not renewed, 0450c): no rent after it (rentRunsOn, endedBefore). */
  notRenewed?: boolean;
  /** Listing management let by the month (0527): who collects the rent (`fixedRent` is the month's), our fee on it, and the
   *  bills the tenant pays. Unset on every other contract, and on one that does not say who collects. */
  rentBy?: RentBy; rentFeePct?: number; tenantPays?: TenantBill[];
}
/** Let by the month to one tenant: a long-term let, or a managed unit whose contract says who collects the rent. Its
 *  month is worked out from the rent, never from reservations. */
export const letByMonth = (t: Pick<Terms, 'model' | 'rentBy'>): boolean => isTenancy(t.model) || !!t.rentBy;
/** What the unit's income is under these terms, for the screens' words. */
export const incomeKind = (t: Pick<Terms, 'model' | 'rentBy'>): IncomeKind => (t.rentBy === 'owner' ? 'fee' : letByMonth(t) ? 'rent' : 'stays');
export interface YearlyGuarantee {
  /** The guarantee for the whole year, and the part that applies (prorated when the contract ends early). */
  annual: number; due: number;
  /** First and last month of this contract year (YYYY-MM), and whether this month's statement carries the true-up. */
  yearFrom: string; yearTo: string; trueUp: boolean;
}

const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const monthsBetween = (a: string, b: string) => {
  const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
};

/** Where `month` falls in a yearly-guarantee contract: the contract year it belongs to and whether it is the year's
 *  last month (or the contract's end month). Null before the contract starts or after it ends. */
export function yearlyFor(month: string, startsOn: string | null, endsOn: string | null, annual: number): YearlyGuarantee | null {
  if (!startsOn) return null;
  const first = startsOn.slice(0, 7), endMonth = endsOn ? endsOn.slice(0, 7) : null;
  const k = monthsBetween(first, month);
  if (k < 0 || (endMonth && month > endMonth)) return null;
  const yearFrom = addMonths(first, Math.floor(k / 12) * 12);
  const fullTo = addMonths(yearFrom, 11);
  const yearTo = endMonth && endMonth < fullTo ? endMonth : fullTo;
  const months = monthsBetween(yearFrom, yearTo) + 1;
  return { annual, due: roundSen((annual * months) / 12), yearFrom, yearTo, trueUp: month === yearTo };
}

/** The split a unit is on. Its contract when it has one; else the unit's own split (Unit资料 rows with no contract
 *  start date have no contract record); else the organisation's default fee. */
export function termsFor(u: UnitRow, defaultFeePct: number): Terms {
  // Misc is charged as the contract tab shows it: the contract's "Deduct miscellaneous charges" box when the unit has a
  // contract, else the unit's own setting. The unit's setting (from the HostPlatform import) no longer overrides a
  // contract whose box is clear: A-35-03A was charged RM 96.67 for November 2026 with its box clear (chew, 8 Dec 2026).
  const miscCharges = u.contract_id ? Number(u.contract_misc ?? 0) === 1 : Number(u.unit_misc ?? 0) === 1;
  const base = { activeFrom: u.starts_on, activeTo: u.ends_on, guaranteeFrom: u.guarantee_starts_on, guaranteeTo: u.guarantee_ends_on, miscCharges,
    notRenewed: Number(u.not_renewed ?? 0) === 1 && !!u.ends_on };
  if (u.contract_id) {
    const model = modelOf(u);
    const agentPct = u.agent_fee_pct == null ? null : Number(u.agent_fee_pct);
    if (model === 'grr') return { ...base, model, basis: 'fixed_rent', source: 'contract', ownerPct: null, fixedRent: Number(u.grr_amount ?? 0), guarantee: 0 };
    if (model === 'master_lease') return { ...base, model, basis: 'none', source: 'contract', ownerPct: null, fixedRent: Number(u.grr_amount ?? 0), guarantee: 0, miscCharges: false };
    if (model === 'management_yearly_guarantee') {
      const annual = Number(u.minimum_guarantee_annual ?? 0);
      return { ...base, model, agentPct, basis: 'share', source: 'contract', ownerPct: 100 - Number(u.management_fee_pct ?? defaultFeePct), fixedRent: 0, guarantee: 0, yearlyGuarantee: annual };
    }
    if (isTenancy(model)) return { ...base, model, basis: 'share', source: 'contract', ownerPct: 100 - Number(u.management_fee_pct ?? 0), fixedRent: Number(u.grr_amount ?? 0), guarantee: 0, miscCharges: false, tenantName: u.tenant_name ?? null };
    if (model === 'management' && isRentBy(u.rent_collected_by)) {
      const rentBy = u.rent_collected_by, fee = Number(u.management_fee_pct ?? defaultFeePct);
      // An owner who collects the rent is paid nothing: the month's income is our fee alone, all of it the operator's.
      return { ...base, model, agentPct, basis: 'share', source: 'contract', ownerPct: rentBy === 'owner' ? 0 : 100 - fee, fixedRent: Number(u.grr_amount ?? 0), guarantee: 0, miscCharges: false,
        rentBy, rentFeePct: fee, tenantPays: rentBy === 'company' ? tenantBillsOf(u.tenant_pays) : [] };
    }
    // A management share never carries a guarantee; one with a guarantee is management_guarantee (modelOf reads a
    // contract with a minimum as that, so the figures are the ones the statement always gave).
    return { ...base, model, agentPct, basis: 'share', source: 'contract', ownerPct: 100 - Number(u.management_fee_pct ?? defaultFeePct), fixedRent: 0,
      guarantee: model === 'management_guarantee' ? Number(u.minimum_guarantee ?? 0) : 0 };
  }
  const none = { activeFrom: null, activeTo: null, guaranteeFrom: null, guaranteeTo: null, miscCharges };
  if (/grr|guaranteed rent/i.test(u.split_kind ?? '') && Number(u.split_value) > 0) return { ...none, model: 'grr', basis: 'fixed_rent', source: 'unit', ownerPct: null, fixedRent: Number(u.split_value), guarantee: 0 };
  if (/profit share/i.test(u.split_kind ?? '') && u.split_value !== null && Number(u.split_value) >= 0 && Number(u.split_value) <= 100) {
    return { ...none, model: 'management', basis: 'share', source: 'unit', ownerPct: Number(u.split_value), fixedRent: 0, guarantee: 0 };
  }
  return { ...none, model: 'management', basis: 'share', source: 'default', ownerPct: 100 - defaultFeePct, fixedRent: 0, guarantee: 0 };
}

/** The unit as it stood under the contract in force in `month`. The current contract applies unless it starts after
 *  the month and an earlier contract of the unit covers it (a unit's history, kept since 0093). A managed unit's rent is
 *  left out of the months before MANAGED_RENT_FROM and of a month whose income was locked without it, which read as they
 *  always did (as locked and from the live figures alike, so nothing of it is carried on as a late change). */
export function unitForMonth(u: UnitRow, month: string): UnitRow {
  const asOf = underContractOf(u, month);
  return asOf.rent_collected_by && (month < MANAGED_RENT_FROM || u.locked_without_rent?.includes(month)) ? { ...asOf, rent_collected_by: null } : asOf;
}
function underContractOf(u: UnitRow, month: string): UnitRow {
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  if (!u.history?.length || !u.starts_on || u.starts_on.slice(0, 10) < endEx) return u;
  const c = u.history.find(h => h.id !== u.contract_id && h.starts_on && h.starts_on.slice(0, 10) < endEx && (!h.ends_on || h.ends_on.slice(0, 10) >= start));
  if (!c) return u;
  return {
    ...u, contract_id: c.id, revenue_model: c.revenue_model, model: c.model, management_fee_pct: c.management_fee_pct, grr_amount: c.grr_amount,
    starts_on: c.starts_on, ends_on: c.ends_on, minimum_guarantee: c.minimum_guarantee, guarantee_starts_on: c.guarantee_starts_on,
    guarantee_ends_on: c.guarantee_ends_on, contract_misc: c.misc_charges, tenant_name: c.tenant_name, agent_fee_pct: c.agent_fee_pct,
    minimum_guarantee_annual: c.minimum_guarantee_annual ?? null, not_renewed: c.not_renewed ?? null,
    rent_collected_by: c.rent_collected_by ?? null, tenant_pays: c.tenant_pays ?? null, contract_code: c.contract_code ?? null,
  };
}

/** PS YGRR: the day a contract's guarantee years count from. Its own start; or, for terms changed from a later month
 *  (the Contract tab's "From which month?", chew 11 Dec 2026), the day the contract they carry on from counted from,
 *  kept on guarantee_starts_on (the form has no guarantee dates for PS YGRR, so nothing else writes them). */
export const ygrrFrom = (c: { starts_on: string | null; guarantee_starts_on: string | null }): string | null =>
  (c.guarantee_starts_on || c.starts_on)?.slice(0, 10) ?? null;

/** PS YGRR: the guarantee years of the contract in force (`asOf`, from unitForMonth) run from its ygrrFrom to the end of
 *  the last of the unit's yearly-guarantee contracts that count from the same day. Terms changed from a later month end
 *  one contract the day before and start the next on its 1st; the guarantee year runs on across them, and what the
 *  owner received under each counts together. `ids`: those contracts. A contract with nothing carried on from it or
 *  to it gives its own start, end and id, as before. */
export function ygrrSpan(asOf: UnitRow): { from: string | null; to: string | null; ids: Set<string> } {
  const from = ygrrFrom(asOf);
  const ids = new Set<string>(asOf.contract_id ? [asOf.contract_id] : []);
  let to = asOf.ends_on?.slice(0, 10) ?? null, open = !asOf.ends_on;
  for (const h of asOf.history ?? []) {
    if (!from || ids.has(h.id) || ygrrFrom(h) !== from || modelOf({ ...h, contract_id: h.id }) !== 'management_yearly_guarantee') continue;
    ids.add(h.id);
    if (!h.ends_on) open = true;
    else if (!to || h.ends_on.slice(0, 10) > to) to = h.ends_on.slice(0, 10);
  }
  return { from, to: open ? null : to, ids };
}

/** A long-term let that ended and was never replaced keeps paying after its end date (owner, 19 Nov 2026: the workbook
 *  pays CONTINEW-A2005 and B17-03A their rent though their contracts ran out in 2025): a month inside or after the end
 *  month of a later contract would have read that one instead (unitForMonth), so this only runs on a lapsed contract.
 *  One marked not renewed (0450c) stops at its end date instead (chew, 7 Dec 2026, of 8TH-A2907: "付到7月罢了"). */
export const rentRunsOn = (month: string, terms: Pick<Terms, 'activeTo' | 'notRenewed'>): boolean =>
  !terms.notRenewed && !!terms.activeTo && terms.activeTo.slice(0, 10) < `${month}-01`;
/** The contract ended for good (not renewed, 0450c) before `month`: no rent that month, whatever its model. */
export const endedBefore = (month: string, terms: Pick<Terms, 'activeTo' | 'notRenewed'>): boolean =>
  !!terms.notRenewed && !!terms.activeTo && terms.activeTo.slice(0, 10) < `${month}-01`;
/** A long-term let's rent for `month` (and a managed unit's, letByMonth): a whole month's rent or none, never a part of one. `tenancyDays` is the days it
 *  pays for. Each month of the term is paid in full, as the owner is paid and the ledger books it (chew agreed on 21 Dec
 *  2026; the owner workbook paid a new let in full from its first month too). Before, a month the tenancy covered in
 *  part was paid by its days, so a let starting part way through a month read less than the owner was paid.
 *  - The first month is paid in full, whatever day the tenancy starts.
 *  - A contract marked not renewed has no rent in its last month when that month is cut short, so a contract of 24
 *    months is paid 24 times (lastPartMonth); a whole last month is paid.
 *  - A contract that ends and is not marked runs on (rentRunsOn), its end month in full too.
 *  A month whose income is locked keeps the rent it was locked with (FrozenIncome), by its days if locked before. */
export function tenancyRentFor(month: string, terms: Terms): { tenancyDays: number; rentExact: number } {
  const days = daysInMonth(month);
  const covered = daysCovered(month, terms.activeFrom, rentRunsOn(month, terms) ? null : terms.activeTo);
  if (!covered || lastPartMonth(month, terms)) return { tenancyDays: 0, rentExact: 0 };
  return { tenancyDays: days, rentExact: terms.fixedRent };
}
/** `month` is the cut-short last month of a long-term let marked not renewed, and not also its first month: it has no
 *  rent (tenancyRentFor). */
export function lastPartMonth(month: string, terms: Pick<Terms, 'activeFrom' | 'activeTo' | 'notRenewed'>): boolean {
  const to = terms.activeTo?.slice(0, 10);
  if (!terms.notRenewed || !to || to.slice(0, 7) !== month || terms.activeFrom?.slice(0, 7) === month) return false;
  const lastDay = new Date(Date.parse(`${monthEndExclusive(month)}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  return to < lastDay;
}

/** What a lock keeps of a unit's month (FrozenIncome): its stays that touch the month, exactly as loaded (payment
 *  pieces and host payout included), and the rent when the unit is let by the month (the whole rent, also of a managed
 *  unit whose owner collects it: the fee is worked out from it). */
export function freezeIncome(unitId: string, month: string, stays: StayRow[], terms: Terms): FrozenIncome {
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  return {
    stays: stays.filter(s => s.unit_id === unitId && s.check_in < endEx && s.check_out > start),
    rent: letByMonth(terms) ? tenancyRentFor(month, terms) : null,
  };
}

/** What a cost lock keeps (FrozenCosts), from the unit's month as its statement works it out now `m`: the costs it counts
 *  under that category (a cost another lock of the month already keeps stays with that lock, so nothing counts twice). */
export function freezeCosts(m: UnitMonth, stage: CostStage): FrozenCosts {
  return { costs: m.stageCosts[stage] };
}

/** What a misc lock keeps (FrozenMisc): the month's misc charge as its statement works it out now, with its occupancy. */
export function freezeMisc(m: UnitMonth): FrozenMisc {
  return { misc: { ...m.miscCharge } };
}

/** What an O2 lock keeps (FrozenO2): the owner adjustments the unit's month `m` takes on its statement, each on the
 *  unit (one with no unit included, as the owner's first unit carries it). */
export function freezeO2(m: UnitMonth, adjustments: AdjustmentRow[]): FrozenO2 {
  const ids = new Set(m.adjustmentIds);
  return { adjustments: adjustments.filter(a => ids.has(a.id)).map(a => ({ ...a, unit_id: m.unitId })) };
}

/** Days of the month inside [from, to] (inclusive dates; null = open). */
function daysCovered(month: string, from: string | null, to: string | null) {
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  const a = from && from > start ? from : start;
  const toEx = to ? new Date(Date.parse(`${to.slice(0, 10)}T00:00:00Z`) + 864e5).toISOString().slice(0, 10) : endEx;
  return nightsInWindow(a, toEx < endEx ? toEx : endEx, start, endEx);
}

/** The statement month that takes a cost: its deduction month, or the month of its date for a cost built without one. */
export const deductMonthOf = (c: Pick<CostRow, 'deduct_month' | 'incurred_on'>) => c.deduct_month ?? c.incurred_on.slice(0, 7);

/** Is a cost deducted later than its own month a late bill? Not a utility bill that only waits for the unit's contract. */
export const isLate = (c: Pick<CostRow, 'category' | 'incurred_on' | 'deduct_month' | 'rolled'>, contracts: readonly ContractRow[] = []): boolean =>
  !!c.rolled && !(isUtility(c.category) && waitsForContract(c.incurred_on.slice(0, 7), deductMonthOf(c),
    contracts.flatMap(x => (x.starts_on ? [{ startsOn: x.starts_on, endsOn: x.ends_on }] : []))));

/** A cost's statement line: its description, and "(late bill)" when it is one (isLate). */
export function costLabel(c: Pick<CostRow, 'description' | 'category' | 'rolled'>): string {
  const text = c.description || c.category;
  return c.rolled ? `${text} (late bill)` : text;
}

export function classifyCost(c: Pick<CostRow, 'category' | 'description' | 'task_kind'>): DeductionCategory {
  const cat = c.category, d = c.description ?? '';
  if (cat === 'cleaning' || cat === 'housekeeping') return c.task_kind === 'deep_clean' || /deep|move-out/i.test(d) ? 'cleaning_deep' : 'cleaning_basic';
  if (cat === 'electricity' || cat === 'water' || cat === 'internet') return cat;
  if (cat === 'sewerage' || (cat === 'utilities' && /indah|sewer|iwk/i.test(d))) return 'sewerage';
  return 'additional';
}

export interface Line {
  type: 'gross' | 'expense' | 'management_fee' | 'adjustment'; category: string | null; description: string; occurredOn: string;
  amount: number; quantity: number | null; unitId: string; reservationId?: string; expenseId?: string; adjustmentId?: string; reference?: string | null;
}
export interface DeductionGroup { category: DeductionCategory; label: string; uom: string; quantity: number; unitPrice: number | null; amount: number }
export interface UnitMonth {
  unitId: string; ownerId: string; month: string; terms: Terms;
  nights: number; days: number; occupancy: number;
  grossExact: number; gross: number; deductionGroups: DeductionGroup[]; deductions: number; deductionsExact: number; net: number;
  ownerPct: number | null; operatorShare: number; ownerShare: number; guarantee: number; topUp: number; fixedRent: number;
  payoutBeforeAdjustments: number; adjustmentsTotal: number; netPayout: number;
  lines: Line[]; adjustmentIds: string[];
  /** The owner-charged costs counted under each cost lock category (what a lock taken now would keep: freezeCosts). */
  stageCosts: Record<CostStage, CostRow[]>;
  /** The misc charge counted (what a misc lock taken now would keep: freezeMisc). */
  miscCharge: { amount: number; exact: number; occupancy: number };
  /** PS YGRR: the contract year this month belongs to; on its last month, the shares checked against the guarantee. */
  yearly?: YearlyGuarantee & { sharesBefore: number | null; yearShares: number | null; cumulative?: number; lastTotal?: number | null };
  /** Things finance should look at before finalising (shown on the statement screen, never on the owner's report). */
  warnings: string[];
  /** The stays counted at RM 0 because no money is recorded on them (owner, 24 Nov 2026: staff enter it from the checks). */
  unpaidStays: Array<{ id: string; checkIn: string; checkOut: string; nights: number; guestName: string | null }>;
  /** Each stay with nights in the month and its part of `gross`, whatever the basis (the Unit report's drawer lists them,
   *  chew 3 Dec 2026). A long-term let has none: its income is the rent. `pieces`: the payments the part is worked out
   *  from that have nights in the month and money on them (the drawer shows the sum on a stay the month cuts). */
  stayIncome: Array<{ id: string; checkIn: string; checkOut: string; guestName: string | null; channel: string; nights: number; amount: number; pieces: StayPiece[]; moved?: StayMoved }>;
  /** A managed unit let by the month (terms.rentBy): the rent of the month and the days it is for, the agent's % of that
   *  rent (part of our fee), the costs charged to the owner that its statement leaves off (the tenant's bills; all of them
   *  when the owner collects the rent), and the nights of any reservations on it, which are not counted. */
  managed?: { rent: number; rentDays: number; agent: number; leftOff: CostRow[]; bookedNights: number };
}

const ymd = (d: string) => d.slice(0, 10);

const partsOf = (s: StayRow): StayPart[] => s.parts ?? [{ check_in: s.check_in, check_out: s.check_out, amount: Number(s.collected_revenue) }];

export { NET_INCOME_FROM } from './revenue';

/** The pieces a stay's income in `month` is worked out from. A stay with no host payout (no booking value, e.g. a direct
 *  booking paid by hand) keeps the money recorded against it, as the calendar has nothing to show for it either. */
const stayIncomeParts = (s: StayRow, month: string): StayPart[] =>
  month >= NET_INCOME_FROM && Number(s.host_payout) > 0
    ? [{ check_in: s.check_in, check_out: s.check_out, amount: Number(s.host_payout) }]
    : partsOf(s);

export interface PaymentPiece { reservation_id: string; amount: number; status: string; kind: string; source: string; note: string | null }

/** What a stay brought in, as pieces each covering its own nights (owner, 10 Oct 2026: statements use the payments
 *  recorded against a booking, booking_payments, where there are any):
 *   - the owner workbook's payout lines (one per Airbnb monthly instalment), each over the dates the line covers
 *     ("Payout line for 2026-09-03 to 2026-10-03", written by the import), received or still expected, as the
 *     workbook counts them. They replace collected_revenue, which the import fills with the same money.
 *   - otherwise collected_revenue (HostPlatform's figure) over the whole stay.
 *   - plus money typed in here (a guest's payment, a site payout recorded by hand, less refunds), over the whole stay.
 *     A direct or Channex booking has no collected_revenue: before this its statement line was RM 0. */
export function stayParts(s: StayRow, pieces: PaymentPiece[]): StayPart[] | undefined {
  if (!pieces.length) return undefined;
  const whole = (amount: number): StayPart => ({ check_in: s.check_in, check_out: s.check_out, amount });
  const lines = pieces.filter(p => p.source === 'owner_workbook' && p.kind === 'ota_payout').map(p => {
    const m = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(p.note ?? '');
    const inside = m && m[1] < m[2] && m[1] >= s.check_in && m[2] <= s.check_out;
    return inside ? { check_in: m![1], check_out: m![2], amount: Number(p.amount) } : whole(Number(p.amount));
  });
  const typed = pieces.filter(p => p.source === 'manual' && p.status === 'received')
    .reduce((n, p) => n + (p.kind === 'refund' ? -Number(p.amount) : Number(p.amount)), 0);
  const parts = lines.length ? lines : [whole(Number(s.collected_revenue))];
  if (typed) parts.push(whole(typed));
  return parts;
}

/** A booking whose guest moved to another unit part way through (reservation_unit_moves, 0450h; chew, 8 Dec 2026): the
 *  stay as two rows, the nights before the move in the unit left and the rest in the unit moved to, each with its own
 *  nights' share of the money (host payout, collected revenue and each payment piece, split by nights: B-31-02 RM
 *  1,943.04 / 12 x 4 = RM 647.68, C-20-08 the other 8 nights, RM 1,295.36), so each owner is credited with their unit's
 *  nights and the two add up to the whole. The unit left is the move's, not HostPlatform's (whose unit the import may
 *  change later). A move day outside the stay (its dates changed since) leaves the stay as it is. */
export function splitMovedStay(s: StayRow, m: StayMoveRow): StayRow[] {
  const ci = ymd(s.check_in), co = ymd(s.check_out), on = ymd(m.moved_on);
  if (!(on > ci && on < co)) return [s];
  const segs = [{ unit: m.from_unit_id, check_in: ci, check_out: on }, { unit: m.to_unit_id, check_in: on, check_out: co }];
  const nights = segs.map(g => nightsInWindow(g.check_in, g.check_out, g.check_in, g.check_out));
  const payout = s.host_payout == null ? null : byNights(Number(s.host_payout), nights);
  const collected = byNights(Number(s.collected_revenue), nights);
  // Each payment piece over the nights it covers that fall in each part of the stay.
  const parts: StayPart[][] = segs.map(() => []);
  for (const p of s.parts ?? []) {
    const inSeg = segs.map(g => nightsInWindow(p.check_in, p.check_out, g.check_in, g.check_out));
    byNights(Number(p.amount), inSeg).forEach((amount, i) => {
      if (inSeg[i] > 0) parts[i].push({ check_in: p.check_in > segs[i].check_in ? p.check_in : segs[i].check_in, check_out: p.check_out < segs[i].check_out ? p.check_out : segs[i].check_out, amount });
    });
  }
  // What the drawer shows the split from: the host payout where there is one (the income from NET_INCOME_FROM), else
  // the money recorded against the stay.
  const amount = Number(s.host_payout) > 0 ? Number(s.host_payout) : partsOf(s).reduce((n, p) => n + Number(p.amount), 0);
  const shares = byNights(amount, nights);
  const move = {
    movedOn: on, fromUnitId: m.from_unit_id, toUnitId: m.to_unit_id,
    fromProperty: m.from_property, fromNumber: m.from_number, toProperty: m.to_property, toNumber: m.to_number,
    stay: { checkIn: ci, checkOut: co, nights: nights[0] + nights[1], amount },
  };
  return segs.map((g, i) => ({
    ...s, unit_id: g.unit, check_in: g.check_in, check_out: g.check_out, collected_revenue: collected[i],
    ...(payout ? { host_payout: payout[i] } : {}), ...(s.parts ? { parts: parts[i] } : {}),
    moved: { ...move, nights: nights[i], amount: shares[i] },
  }));
}

/** The last month whose misc charge counts the owner's own nights in its occupancy: the owner workbook's months did
 *  (chew, 1 Dec 2026: "excel 有算就算"). From November 2026 an owner's own stay does not count (chew, 8 Dec 2026:
 *  "owner stay misc charge不算"). */
export const OWNER_NIGHTS_IN_MISC_UNTIL = '2026-10';
/** PS YGRR: the first month worked out by the monthly rule (the operator's share rounded, the guarantee earned so far
 *  topped up at once; finance, 9 Dec 2026: "starting Nov26"). Earlier months keep what they were: the owner's share
 *  rounded and no top-up here (the owner workbook paid any). */
export const GRR_MONTHLY_FROM = '2026-11';

/** One unit, one month. `stays`, `costs` and `adjustments` may hold other months and units: only what belongs here is used.
 *  adjustments: pass the ones to put on this statement (the caller decides: open ones for a new statement, dated ones for history). */
export function computeUnitMonth(month: string, unit: UnitRow, terms: Terms, stays: StayRow[], costs: CostRow[], adjustments: AdjustmentRow[], miscMonthly: number, frozen?: FrozenIncome, kept?: KeptDeductions, ownerNights = 0): UnitMonth {
  const start = `${month}-01`, endEx = monthEndExclusive(month), days = daysInMonth(month), end = new Date(Date.parse(`${endEx}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const lines: Line[] = [];

  // Income: each stay's nights in the month and that share of its payout. A unit let by the month or a master lease has no
  // stays that belong to the owner (the tenant's rent is the income; under a master lease all trading is the company's).
  // A month whose income is locked is worked out from the stays as they were when it was locked.
  const byMonth = letByMonth(terms);
  const ownTrading = !byMonth && terms.model !== 'master_lease';
  const mine = (frozen ? frozen.stays : stays).filter(s => s.unit_id === unit.id && ownTrading).map(s => {
    const n = nightsInWindow(ymd(s.check_in), ymd(s.check_out), start, endEx);
    // Each payment piece is split by night over the nights it covers, so a long stay paid in monthly instalments is
    // credited to each month by its own instalment rather than by the stay's average night.
    const parts = stayIncomeParts(s, month);
    const pieces: StayPiece[] = parts.map(p => ({ amount: p.amount, nights: nightsInWindow(p.check_in, p.check_out, start, endEx), of: nightsInWindow(p.check_in, p.check_out, p.check_in, p.check_out) }));
    const exact = pieces.reduce((sum, p) => sum + prorate(p.amount, p.nights, p.of), 0);
    return { s, n, exact, paid: parts.reduce((sum, p) => sum + p.amount, 0), pieces: pieces.filter(p => p.nights > 0 && p.of > 0 && p.amount !== 0) };
  }).filter(x => x.n > 0).sort((a, b) => a.s.check_in.localeCompare(b.s.check_in));
  const nights = mine.reduce((n, x) => n + x.n, 0);
  // Let by the month: the month's rent, for the days of the month the tenancy covers (as locked, when the income is).
  // When the owner collects the rent, our fee on it is all that comes in.
  const { tenancyDays, rentExact } = byMonth ? (frozen?.rent ?? tenancyRentFor(month, terms)) : { tenancyDays: 0, rentExact: 0 };
  const grossExact = mine.reduce((n, x) => n + x.exact, 0) + (terms.rentBy === 'owner' ? (rentExact * (terms.rentFeePct ?? 0)) / 100 : rentExact);
  const gross = roundSen(grossExact);
  // Each stay's line is rounded so that the lines add up to the rounded total (largest remainder).
  const floors = mine.map(x => Math.floor(x.exact));
  let left = gross - floors.reduce((a, b) => a + b, 0);
  const order = mine.map((x, i) => [i, x.exact - floors[i]] as const).sort((a, b) => b[1] - a[1]);
  for (const [i] of order) { if (left <= 0) break; floors[i]++; left--; }
  if (left < 0) floors[floors.length - 1] += left;

  // Deductions, by the workbook's rows.
  // A master lease and a long-term let deduct nothing from the owner: every cost of the unit is the company's, and the
  // owner gets the whole rent (owner, 19 Nov 2026: "long term 是我们自己出的", as the workbook's LT rows). A cost category whose lock is
  // on takes the costs that lock kept, as they were; an open one takes today's costs of the category, less any cost a
  // lock of this month keeps (a cost re-categorised after a lock still counts once, where it was kept). The misc charge
  // likewise, when misc is locked. A managed unit deducts nothing when its owner collects the rent (the owner pays the
  // bills), and never a bill its tenant pays: that is a term of the contract, so it holds for a kept cost too.
  const thisMonth = (c: CostRow) => c.unit_id === unit.id && deductMonthOf(c) === month;
  const keptIds = new Set(COST_STAGES.flatMap(s => kept?.[s]?.costs.map(c => c.id) ?? []));
  const companyCosts = terms.basis === 'none' || isTenancy(terms.model) || terms.rentBy === 'owner';
  const costsOf = (s: CostStage) => (kept?.[s] ? kept[s]!.costs.filter(thisMonth)
    : costs.filter(c => thisMonth(c) && !keptIds.has(c.id) && costStageOf(c.category, c.description) === s));
  const tenantsBill = (c: CostRow) => !!terms.tenantPays?.some(bill => bill === classifyCost(c));
  const stageCosts = Object.fromEntries(COST_STAGES.map(s => [s, companyCosts ? [] : costsOf(s).filter(c => !tenantsBill(c))])) as Record<CostStage, CostRow[]>;
  const managed: UnitMonth['managed'] = terms.rentBy ? {
    rent: roundSen(rentExact), rentDays: tenancyDays, agent: roundSen((rentExact * (terms.agentPct ?? 0)) / 100), leftOff: COST_STAGES.flatMap(costsOf).filter(c => companyCosts || tenantsBill(c)),
    bookedNights: stays.filter(s => s.unit_id === unit.id).reduce((n, s) => n + nightsInWindow(ymd(s.check_in), ymd(s.check_out), start, endEx), 0),
  } : undefined;
  const myCosts = COST_STAGES.flatMap(s => stageCosts[s]).sort((a, b) => a.incurred_on.localeCompare(b.incurred_on));
  const occupancy = nights / days;
  // RM 100 (the setting) times the occupancy rate, never more than the RM 100 (staff sheet UNIT, 26 Oct 2026). The
  // owner's own nights count only in the owner workbook's months (OWNER_NIGHTS_IN_MISC_UNTIL); they earn nothing, so
  // income and the unit's nights stay the guests'.
  const keptMisc = kept?.misc?.misc ?? null;
  const liveMiscOccupancy = (nights + (month <= OWNER_NIGHTS_IN_MISC_UNTIL ? ownerNights : 0)) / days;
  const miscExact = keptMisc ? keptMisc.exact : terms.miscCharges && terms.basis === 'share' ? miscMonthly * Math.min(1, liveMiscOccupancy) : 0;
  const misc = keptMisc ? keptMisc.amount : roundSen(miscExact);
  const miscOccupancy = keptMisc ? keptMisc.occupancy : liveMiscOccupancy;
  const groups = new Map<DeductionCategory, { quantity: number; amounts: number[] }>();
  for (const c of myCosts) {
    const cat = classifyCost(c);
    const g = groups.get(cat) ?? { quantity: 0, amounts: [] };
    g.quantity += 1; g.amounts.push(Number(c.amount)); groups.set(cat, g);
  }
  const deductionGroups: DeductionGroup[] = DEDUCTIONS.map(([category, label, uom]) => {
    if (category === 'misc') return { category, label, uom, quantity: misc ? 1 : 0, unitPrice: misc || null, amount: misc };
    const g = groups.get(category);
    const amount = g ? g.amounts.reduce((a, b) => a + b, 0) : 0;
    const perSession = uom === 'sessions';
    const uniform = g && g.amounts.every(a => a === g.amounts[0]);
    return {
      category, label, uom,
      quantity: g ? (perSession || category === 'additional' ? g.quantity : 1) : 0,
      unitPrice: !g ? null : perSession || category === 'additional' ? (uniform ? g.amounts[0] : null) : amount,
      amount,
    };
  });
  const costTotal = myCosts.reduce((n, c) => n + Number(c.amount), 0);
  const deductions = costTotal + misc, deductionsExact = costTotal + miscExact;
  const net = gross - deductions;

  // The split.
  let ownerShare = 0, operatorShare = 0, topUp = 0, guarantee = 0, fixedRent = 0, payoutBeforeAdjustments = 0;
  let yearly: UnitMonth['yearly'];
  if (terms.basis === 'none') {
    // Master lease: nothing earned or owed by the owner through a statement.
  } else if (byMonth) {
    // The management fee is the operator's percentage of the rent; the owner gets the rest of the net. On a managed unit
    // whose owner collects the rent the income is the fee itself, so nothing is left for the owner.
    operatorShare = roundSen((gross * (100 - (terms.ownerPct ?? 100))) / 100);
    ownerShare = payoutBeforeAdjustments = net - operatorShare;
  } else if (terms.basis === 'fixed_rent') {
    // The workbook pays the whole month's rent whatever the contract dates say (rents run on past their end date
    // and a new one is paid in full from its first month), so the rent is not prorated. A contract that ended for
    // good (not renewed) pays nothing after its end month, but a month whose income was locked keeps the rent it was
    // locked with: the Unit report reads a long-term let this way (unitReport.ts asTrading), and a lock never changes.
    fixedRent = payoutBeforeAdjustments = endedBefore(month, terms) && !frozen ? 0 : roundSen(terms.fixedRent);
    operatorShare = net - fixedRent;
  } else {
    // The owner's share is taken from the net income as printed (2,647.45 x 85% = 2,250.33 on the sample report), so
    // the owner can check every figure on the page. The workbook's own sheet multiplies the unrounded net; the two can
    // differ by a sen (3 of 112 units in August 2026).
    const shareExact = (net * (terms.ownerPct ?? 0)) / 100;
    ownerShare = roundSen(shareExact);
    const gDays = terms.guarantee ? (terms.guaranteeFrom || terms.guaranteeTo ? daysCovered(month, terms.guaranteeFrom, terms.guaranteeTo) : days) : 0;
    const guaranteeExact = (terms.guarantee * gDays) / days;
    guarantee = roundSen(guaranteeExact);
    if (terms.guarantee > 0 && guaranteeExact > shareExact + 1e-9) {
      payoutBeforeAdjustments = guarantee; topUp = guarantee - ownerShare;
    } else {
      payoutBeforeAdjustments = ownerShare;
    }
    // Two units under one monthly guarantee (grr_units: A-47-12 and A-47-12 (2), finance 9 Dec 2026: "combine together
    // and have a guarantee only"): the lead's guarantee is the pair's, topped up on both shares together; the other
    // unit pays its own share, no guarantee of its own. From November 2026 (Jan–Oct are finance's own figures).
    const onePair = terms.model === 'management_guarantee' && month >= GRR_MONTHLY_FROM;
    if (onePair && unit.grr_role === 'member') {
      guarantee = 0; topUp = 0; payoutBeforeAdjustments = ownerShare;
    } else if (onePair && unit.grr_role === 'lead' && unit.grr_partner_share !== undefined) {
      const shares = ownerShare + unit.grr_partner_share;
      topUp = terms.guarantee > 0 && guarantee > shares ? guarantee - shares : 0;
      payoutBeforeAdjustments = ownerShare + topUp;
    }
    operatorShare = net - ownerShare;
    // PS YGRR (Package D), as finance's statements work it (9 Dec 2026): the operator's share is rounded and the owner
    // has the rest (3,869.86 x 25% = 967.465, so 967.47 and 2,902.39), and the yearly guarantee is earned month by
    // month (grrTracker.ts): whenever what the owner has received in the contract year falls short of the guarantee
    // earned so far, the company tops up at once. A top-up is never taken back.
    if (terms.model === 'management_yearly_guarantee') {
      const live = month >= GRR_MONTHLY_FROM;
      if (live) {
        operatorShare = roundSen((net * (100 - (terms.ownerPct ?? 0))) / 100);
        if (unit.grr_role === 'lead' && unit.grr_partner_net !== undefined)
          operatorShare = roundSen(((net + unit.grr_partner_net) * (100 - (terms.ownerPct ?? 0))) / 100) - (unit.grr_partner_operator ?? 0);
        ownerShare = payoutBeforeAdjustments = net - operatorShare;
      }
      // A pair sharing one guarantee: the lead works it out on both shares; the other half shows its share only.
      const annual = unit.grr_role === 'member' ? 0 : grrAnnualOf(unit, month, terms.yearlyGuarantee ?? 0);
      const span = ygrrSpan(unit);
      const cy = annual ? contractYearOf(month, unit.grr_year_from ?? span.from, span.to) : null;
      if (cy && annual) {
        const cumulative = grrEarned(month, cy, annual);
        const lastTotal = unit.grr_last_total ?? null;
        const shares = ownerShare + (unit.grr_role === 'lead' ? unit.grr_partner_share ?? 0 : 0);
        yearly = { annual, due: grrEarned(cy.toMonth, cy, annual), yearFrom: cy.fromMonth, yearTo: cy.toMonth, trueUp: false,
          sharesBefore: lastTotal, yearShares: lastTotal === null ? null : lastTotal + shares, cumulative, lastTotal };
        if (live && lastTotal !== null && cumulative > lastTotal + shares) {
          topUp = cumulative - (lastTotal + shares); payoutBeforeAdjustments = ownerShare + topUp; guarantee = cumulative;
        }
      }
    }
  }

  // Lines, in the order the report shows them. A fixed-rent owner's statement carries the rent, not the unit's trading.
  const label = `${unit.property_name} ${unit.unit_number}`;
  if (byMonth) {
    // A month locked while the rent went by its days keeps that rent, and its line still says so. A first month that
    // starts after the 1st is paid in full, and its line says from when.
    const from = terms.activeFrom?.slice(0, 10);
    const note = tenancyDays !== days ? ` (${tenancyDays} of ${days} days)` : from && from.slice(0, 7) === month && from > start ? ` (from ${from}, the first month in full)` : '';
    // A managed unit's line is there at RM 0 too (no Owner (RM) on the contract yet): the statement says what it is for.
    if (gross || (terms.rentBy && tenancyDays)) lines.push({ type: 'gross', category: terms.rentBy === 'owner' ? 'rent_fee' : 'long_term_rent', unitId: unit.id, quantity: tenancyDays, amount: gross, occurredOn: start,
      description: terms.rentBy === 'owner' ? `${label} · ${fmtPct(terms.rentFeePct ?? 0)} of the monthly rent ${rmText(rentExact)}, which the owner collects${note}`
        : `${label} · monthly rent${terms.tenantName ? ` from ${terms.tenantName}` : ''}${note}` });
    for (const c of myCosts) lines.push({
      type: 'expense', category: classifyCost(c), unitId: unit.id, expenseId: c.id, quantity: 1, amount: -Number(c.amount), occurredOn: c.incurred_on,
      description: costLabel(c), reference: c.reference,
    });
    if (operatorShare) lines.push({ type: 'management_fee', category: 'operator_share', unitId: unit.id, quantity: null, amount: -operatorShare, occurredOn: end,
      description: terms.rentBy === 'owner' ? 'To Operator' : `${fmtPct(100 - (terms.ownerPct ?? 100))} To Operator (of the rent)` });
  } else if (terms.basis === 'share') {
    mine.forEach((x, i) => lines.push({
      type: 'gross', category: 'hospitality', unitId: unit.id, reservationId: x.s.id, quantity: x.n, amount: floors[i], occurredOn: x.s.check_in > start ? ymd(x.s.check_in) : start,
      description: `${label} · ${x.s.guest_name || 'Guest'} · ${ymd(x.s.check_in)} to ${ymd(x.s.check_out)}${x.n !== nightsInWindow(ymd(x.s.check_in), ymd(x.s.check_out), ymd(x.s.check_in), ymd(x.s.check_out)) ? ` (${x.n} ${x.n === 1 ? 'night' : 'nights'} in ${month})` : ''}`,
      reference: x.s.external_ref,
    }));
    for (const c of myCosts) lines.push({
      type: 'expense', category: classifyCost(c), unitId: unit.id, expenseId: c.id, quantity: 1, amount: -Number(c.amount), occurredOn: c.incurred_on,
      description: costLabel(c), reference: c.reference,
    });
    if (misc) lines.push({ type: 'expense', category: 'misc', unitId: unit.id, quantity: miscOccupancy, amount: -misc, occurredOn: end,
      description: `Miscellaneous charges (RM ${(miscMonthly / 100).toFixed(2)} x ${(miscOccupancy * 100).toFixed(2)}% occupancy)` });
    if (operatorShare) lines.push({ type: 'management_fee', category: 'operator_share', unitId: unit.id, quantity: null, amount: -operatorShare, occurredOn: end,
      description: `${fmtPct(100 - (terms.ownerPct ?? 0))} To Operator` });
    if (topUp) lines.push({ type: 'adjustment', category: 'guarantee_top_up', unitId: unit.id, quantity: null, amount: topUp, occurredOn: end,
      description: yearly
        ? `GRR top-up (guarantee earned ${yearly.yearFrom} to ${month} RM ${(guarantee / 100).toFixed(2)}; owner received to date RM ${((yearly.yearShares ?? 0) / 100).toFixed(2)})`
        : `Minimum guarantee top-up (guaranteed RM ${(guarantee / 100).toFixed(2)})` });
  } else if (fixedRent) {
    lines.push({ type: 'adjustment', category: 'fixed_rent', unitId: unit.id, quantity: null, amount: fixedRent, occurredOn: end, description: `${label}: fixed monthly rent` });
  }
  const mineAdj = adjustments.filter(a => a.unit_id === unit.id);
  for (const a of mineAdj) lines.push({
    type: 'adjustment', category: Number(a.amount) >= 0 ? 'owner_credit' : 'owner_charge', unitId: unit.id, adjustmentId: a.id, quantity: null,
    amount: Number(a.amount), occurredOn: a.occurred_on, description: a.description.replace(/^O2:\s*/i, ''), reference: a.reference,
  });
  const adjustmentsTotal = mineAdj.reduce((n, a) => n + Number(a.amount), 0);
  const warnings: string[] = [];
  const unpaid = mine.filter(x => !(x.paid > 0));
  if (unpaid.length) warnings.push(`${unpaid.length} ${unpaid.length === 1 ? 'reservation has' : 'reservations have'} no host payout recorded (${unpaid.reduce((n, x) => n + x.n, 0)} nights counted at RM 0): ${unpaid.map(x => `${x.s.check_in} to ${x.s.check_out}`).join(', ')}.`);
  const kind = terms.rentBy ? 'Listing management' : 'Long-term let';
  if (byMonth && !rentExact && !endedBefore(month, terms)) {
    warnings.push(lastPartMonth(month, terms)
      ? `The contract ends on ${terms.activeTo!.slice(0, 10)} and was not renewed: its last month is cut short, so there is no rent (its first month was paid in full).`
      : terms.rentBy && tenancyDays ? (terms.fixedRent > 0 ? `${kind}: this month's income was locked before the monthly rent was on the contract, so there is none in it.`
        : `${kind}: the contract has no Owner (RM) amount, so no ${terms.rentBy === 'owner' ? 'operator share' : 'rent'} is worked out. Enter the monthly rent on the contract.`)
      : `${kind} with no rent this month: check the ${terms.rentBy ? '' : 'tenancy '}dates on the contract.`);
  }
  if (byMonth && rentRunsOn(month, terms)) warnings.push(`${kind}: the contract ended on ${terms.activeTo!.slice(0, 10)} and has not been renewed, so the rent runs on as before. Renew the contract on the unit.`);
  if (managed?.bookedNights) warnings.push(`${kind}: ${managed.bookedNights} ${managed.bookedNights === 1 ? 'night' : 'nights'} of reservations on this unit are not counted, as the contract lets it by the month.`);
  if (terms.rentBy === 'owner') {
    // The owner pays the utilities; anything else put on the owner (a repair we paid) has no rent here to come off.
    const other = managed!.leftOff.filter(c => costStageOf(c.category, c.description) !== 'utilities').reduce((n, c) => n + Number(c.amount), 0);
    if (other) warnings.push(`${kind}: ${rmText(other)} of cleaning and other costs put on the owner is not on the statement, as the owner collects the rent. Bill the owner for it.`);
  }
  if ((byMonth || terms.basis === 'fixed_rent') && endedBefore(month, terms)) {
    const kept = byMonth ? rentExact > 0 : fixedRent > 0;
    warnings.push(`The contract ended on ${terms.activeTo!.slice(0, 10)} and was not renewed, ${kept ? 'but this month\'s income was locked with the rent in it.' : 'so there is no rent.'}`);
  }
  if (yearly && yearly.lastTotal === null) warnings.push(`Yearly guarantee: the earlier months of the contract year (from ${yearly.yearFrom}) were not worked out here, so no top-up is shown.`);
  if (terms.source === 'default') warnings.push(`No contract or split on this unit: the default ${fmtPct(100 - (terms.ownerPct ?? 0))} operator share was used.`);

  return {
    unitId: unit.id, ownerId: unit.owner_id, month, terms, nights, days, occupancy,
    grossExact, gross, deductionGroups, deductions, deductionsExact, net,
    ownerPct: terms.ownerPct, operatorShare, ownerShare, guarantee, topUp, fixedRent, yearly,
    payoutBeforeAdjustments, adjustmentsTotal, netPayout: payoutBeforeAdjustments + adjustmentsTotal,
    lines, adjustmentIds: mineAdj.map(a => a.id), warnings,
    unpaidStays: unpaid.map(x => ({ id: x.s.id, checkIn: x.s.check_in, checkOut: x.s.check_out, nights: x.n, guestName: x.s.guest_name })),
    stayIncome: mine.map((x, i) => ({ id: x.s.id, checkIn: ymd(x.s.check_in), checkOut: ymd(x.s.check_out), guestName: x.s.guest_name, channel: x.s.channel, nights: x.n, amount: floors[i], pieces: x.pieces,
      ...(x.s.moved ? { moved: x.s.moved } : {}) })),
    stageCosts, miscCharge: { amount: misc, exact: miscExact, occupancy: miscOccupancy }, managed,
  };
}

export const fmtPct = (p: number) => `${Number(p.toFixed(2))}%`;
const rmText = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Does this unit belong on a statement this month: anything earned, charged, owed or guaranteed. A managed unit let by the
 *  month does in every month its contract covers, also with nothing to pay (the owner collects the rent). */
export const hasActivity = (m: UnitMonth) => m.terms.basis === 'none'
  ? m.adjustmentIds.length > 0
  : m.nights > 0 || m.gross !== 0 || m.deductions !== 0 || m.adjustmentIds.length > 0 || m.fixedRent !== 0 || m.guarantee !== 0 || (m.managed?.rentDays ?? 0) > 0;

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

/** `frozen`: the months whose income is locked, by `${unitId}|${month}` (lockId: the owner_report_locks row). Leave it
 *  out ({ ...inputs, frozen: undefined }) to work the months out from the live bookings instead. `deductions`: the
 *  cost and misc locks of each unit-month (unfreeze turns some of them live). `o2`: the months whose O2 is locked. */
export interface Inputs {
  units: UnitRow[]; stays: StayRow[]; costs: CostRow[]; adjustments: AdjustmentRow[];
  frozen?: Map<string, FrozenIncome & { lockId: string }>;
  deductions?: Map<string, KeptDeductions>;
  o2?: Map<string, FrozenO2 & { lockId: string }>;
  /** The owner adjustments an O2 lock of a month outside this load keeps: only that month's statement takes them. */
  keptElsewhere?: Set<string>;
  /** The owners' own stays (channel owner_stay): no income; the misc charge counts their nights up to October 2026 only
   *  (OWNER_NIGHTS_IN_MISC_UNTIL). */
  ownerStays?: OwnerStayRow[];
}

/** An owner's own stay in their unit, for the misc charge's occupancy. */
export interface OwnerStayRow { unit_id: string; check_in: string; check_out: string }

/** The inputs with these locked categories turned live, the others still as locked (the late update's runs:
 *  ownerLocks.ts syncLate). Income drops the frozen stays; a cost category or misc drops that part of every unit-month's
 *  kept deductions. O2 is left as it is. */
export function unfreeze(inputs: Inputs, stages: Stage[]): Inputs {
  const live = new Set<string>(stages);
  const deductions = inputs.deductions && new Map([...inputs.deductions].map(([k, v]) =>
    [k, Object.fromEntries(Object.entries(v).filter(([s]) => !live.has(s))) as KeptDeductions]));
  return { ...inputs, frozen: live.has('income') ? undefined : inputs.frozen, deductions };
}

/** Whether the locks table exists yet (migration 0302), so this code can ship before the migration is applied. Once
 *  it is there it stays; until then it is asked again on each load. */
let locksTable = false;
export async function hasLocksTable(q: Query): Promise<boolean> {
  if (!locksTable) locksTable = !!(await q<{ ok: boolean }>(`SELECT to_regclass('owner_report_locks') IS NOT NULL AS ok`))[0]?.ok;
  return locksTable;
}

/** Whether the table of bookings moved between units exists yet (migration 0450h), asked the same way (unitMoves.ts). */
export const hasMovesTable = (q: Query): Promise<boolean> => movesReady(sql => q<{ ok: boolean }>(sql));

/** Whether the table of the company's share of late changes exists yet (migration 0308), asked the same way. */
let companyLateTable = false;
export async function hasCompanyLateTable(q: Query): Promise<boolean> {
  if (!companyLateTable) companyLateTable = !!(await q<{ ok: boolean }>(`SELECT to_regclass('company_late_changes') IS NOT NULL AS ok`))[0]?.ok;
  return companyLateTable;
}

/** Each unit with its current contract, as the statement reads it. not_renewed (0450c), rent_collected_by and tenant_pays
 *  (0527) are read through to_jsonb, so this runs before those columns exist (null then). */
export const UNIT_SQL = `
  SELECT u.id, u.owner_id, o.display_name AS owner_name, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.unit_code, p.name AS property_name, u.address,
         u.package, u.term, u.split_kind, u.split_value, u.misc_charges AS unit_misc,
         c.id AS contract_id, c.model, c.management_fee_pct, c.grr_amount, c.starts_on, c.ends_on,
         c.minimum_guarantee, c.guarantee_starts_on, c.guarantee_ends_on, c.misc_charges AS contract_misc,
         c.revenue_model, c.tenant_name, c.agent_fee_pct, c.minimum_guarantee_annual, c.contract_code,
         (to_jsonb(c)->>'not_renewed')::int AS not_renewed, to_jsonb(c)->>'rent_collected_by' AS rent_collected_by, to_jsonb(c)->>'tenant_pays' AS tenant_pays
  FROM units u JOIN properties p ON p.id = u.property_id JOIN owners o ON o.id = u.owner_id
  LEFT JOIN owner_contracts c ON c.id = u.contract_id`;

/** A contract as a unit's history keeps it (ContractRow). */
const CONTRACT_COLS = `c.id, c.unit_id, c.revenue_model, c.model, c.management_fee_pct, c.grr_amount, c.starts_on, c.ends_on, c.minimum_guarantee,
               c.guarantee_starts_on, c.guarantee_ends_on, c.misc_charges, c.tenant_name, c.agent_fee_pct, c.minimum_guarantee_annual, c.contract_code,
               (to_jsonb(c)->>'not_renewed')::int AS not_renewed, to_jsonb(c)->>'rent_collected_by' AS rent_collected_by, to_jsonb(c)->>'tenant_pays' AS tenant_pays`;
/** Rows by their unit, each unit's in the order they came. */
const byUnit = <T extends { unit_id: string }>(rows: readonly T[]): Map<string, T[]> => {
  const of = new Map<string, T[]>();
  for (const c of rows) { const l = of.get(c.unit_id); if (l) l.push(c); else of.set(c.unit_id, [c]); }
  return of;
};

/** Every unit with its contracts and nothing of any month: enough for unitForMonth, so for what a month's contract alone
 *  decides (unitReport.ts unitGroups). The months themselves are loadInputs. */
export async function loadUnits(q: Query): Promise<UnitRow[]> {
  const [units, contracts] = await Promise.all([
    q<UnitRow>(UNIT_SQL),
    q<ContractRow>(`SELECT ${CONTRACT_COLS} FROM owner_contracts c WHERE c.unit_id IS NOT NULL ORDER BY c.starts_on DESC, c.created_at DESC`),
  ]);
  const historyOf = byUnit(contracts);
  return units.map(u => ({ ...u, history: historyOf.get(u.id) ?? [] }));
}

/** Everything needed for [from, toExclusive), for every unit, some owners' units, some units, or one unit. One query. */
export async function loadInputs(q: Query, from: string, toExclusive: string, scope: { ownerIds?: string[]; unitIds?: string[]; unitId?: string } = {}): Promise<Inputs> {
  const unitWhere = scope.unitId ? 'WHERE u.id = ?'
    : scope.unitIds ? 'WHERE u.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))'
    : scope.ownerIds ? 'WHERE u.owner_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))' : '';
  const unitArg = scope.unitId ? [scope.unitId] : scope.unitIds ? [JSON.stringify(scope.unitIds)] : scope.ownerIds ? [JSON.stringify(scope.ownerIds)] : [];
  const withLocks = await hasLocksTable(q);
  const withMoves = await hasMovesTable(q);
  // One statement, each list as json (json, not jsonb, keeps the columns in order). With prepare: false (db.ts) the
  // database library waits on every statement that carries a value twice and holds the next one back meanwhile, so the
  // six lists this used to read one by one were twelve waits in a row; the Dashboard waits on this. Stays come in a
  // fixed order, so two check-ins on the same day always list (and share out a rounding sen) the same way.
  const [loaded] = await q<{ units: UnitRow[] | null; stays: StayRow[] | null; costs: CostRow[] | null; adjustments: AdjustmentRow[] | null; history: ContractRow[] | null; pieces: PaymentPiece[] | null;
    locks: { id: string; unit_id: string; month: string; stage: string; frozen: Partial<FrozenIncome> & Partial<FrozenCosts> & Partial<FrozenMisc> & Partial<FrozenO2> }[] | null; kept_elsewhere: string[] | null;
    owner_stays: OwnerStayRow[] | null; moves: StayMoveRow[] | null }>(`
    WITH su AS (SELECT u.id, u.owner_id FROM units u JOIN properties p ON p.id = u.property_id JOIN owners o ON o.id = u.owner_id ${unitWhere}),
    st AS (
      SELECT r.id, r.unit_id, r.check_in, r.check_out, r.collected_revenue, r.channel, r.external_ref, g.full_name AS guest_name,
             GREATEST(0, r.gross_booking_value - COALESCE(r.channel_fee, 0)) AS host_payout
      FROM reservations r LEFT JOIN guests g ON g.id = r.guest_id
      WHERE r.state IN ('confirmed','checked_in','checked_out') AND r.channel NOT IN ('maintenance_block','owner_stay')
        AND r.check_in < ? AND r.check_out > ?
        -- A booking whose guest moved between units (0450h) belongs to both: each takes its own nights (splitMovedStay).
        AND (r.unit_id IN (SELECT id FROM su)${withMoves ? `
          OR r.id IN (SELECT m.reservation_id FROM reservation_unit_moves m WHERE m.from_unit_id IN (SELECT id FROM su) OR m.to_unit_id IN (SELECT id FROM su))` : ''}))
    SELECT
      (SELECT json_agg(x ORDER BY x.property_name, x.unit_number) FROM (${UNIT_SQL} WHERE u.id IN (SELECT id FROM su)) x) AS units,
      (SELECT json_agg(x ORDER BY x.check_in, x.id) FROM st x) AS stays,
      (SELECT json_agg(x) FROM (
        SELECT e.id, e.unit_id, e.category, e.description, e.amount, e.incurred_on, e.deduct_month, e.rolled, e.reference, t.kind AS task_kind
        FROM expenses e LEFT JOIN tasks t ON t.id = e.task_id
        WHERE e.charge_to = 'owner' AND NOT e.record_only AND e.deduct_month >= substr(?, 1, 7) AND e.deduct_month < substr(?, 1, 7) AND e.unit_id IN (SELECT id FROM su)) x) AS costs,
      (SELECT json_agg(x ORDER BY x.occurred_on, x.id) FROM (
        SELECT a.id, a.owner_id, a.unit_id, a.kind, a.amount, a.description, a.occurred_on, a.reference, a.state, a.statement_id
        FROM owner_adjustments a
        WHERE a.state <> 'held' AND a.occurred_on < ? AND a.owner_id IN (SELECT owner_id FROM su)) x) AS adjustments,
      (SELECT json_agg(x ORDER BY c.starts_on DESC, c.created_at DESC) FROM owner_contracts c CROSS JOIN LATERAL (
        SELECT ${CONTRACT_COLS}) x
        WHERE c.unit_id IN (SELECT id FROM su)) AS history,
      -- The payments recorded against these stays.
      (SELECT json_agg(x) FROM (
        SELECT bp.reservation_id, bp.amount, bp.status, bp.kind, bp.source, bp.note FROM booking_payments bp
        WHERE bp.reservation_id IN (SELECT id FROM st)) x) AS pieces,
      -- The months whose income, deductions or O2 are locked: worked out from what each lock kept.
      ${withLocks ? `(SELECT json_agg(x) FROM (
        SELECT l.id, l.unit_id, l.month, l.stage, l.frozen FROM owner_report_locks l
        WHERE l.month >= substr(?, 1, 7) AND l.month < substr(?, 1, 7) AND l.unit_id IN (SELECT id FROM su)) x)` : 'NULL::json'} AS locks,
      -- The owner adjustments an O2 lock of another month keeps (0303): no statement of these months takes them.
      ${withLocks ? `(SELECT json_agg(DISTINCT e.id) FROM owner_report_locks l CROSS JOIN LATERAL jsonb_to_recordset(l.frozen->'adjustments') AS e(id text)
        WHERE l.stage = 'o2' AND (l.month < substr(?, 1, 7) OR l.month >= substr(?, 1, 7))
          AND l.unit_id IN (SELECT x.id FROM units x WHERE x.owner_id IN (SELECT owner_id FROM su)))` : 'NULL::json'} AS kept_elsewhere,
      -- The owners' own stays: not income, but nights the misc charge counts (chew, 1 Dec 2026).
      (SELECT json_agg(x ORDER BY x.check_in) FROM (
        SELECT r.unit_id, r.check_in, r.check_out FROM reservations r
        WHERE r.state IN ('confirmed','checked_in','checked_out') AND r.channel = 'owner_stay'
          AND r.check_in < ? AND r.check_out > ? AND r.unit_id IN (SELECT id FROM su)) x) AS owner_stays,
      -- The moves of these bookings (0450h), with each unit's building and number for the drawer.
      ${withMoves ? `(SELECT json_agg(x) FROM (
        SELECT m.reservation_id, m.moved_on, m.from_unit_id, m.to_unit_id,
               fp.name AS from_property, COALESCE(NULLIF(fu.unit_code, ''), fu.unit_number) AS from_number,
               tp.name AS to_property, COALESCE(NULLIF(tu.unit_code, ''), tu.unit_number) AS to_number
        FROM reservation_unit_moves m
        JOIN units fu ON fu.id = m.from_unit_id JOIN properties fp ON fp.id = fu.property_id
        JOIN units tu ON tu.id = m.to_unit_id JOIN properties tp ON tp.id = tu.property_id
        WHERE m.reservation_id IN (SELECT id FROM st)) x)` : 'NULL::json'} AS moves`,
    ...unitArg, toExclusive, from, from, toExclusive, toExclusive, ...(withLocks ? [from, toExclusive, from, toExclusive] : []), toExclusive, from);
  const [units, stays, costs, adjustments, history, pieces] = [loaded.units ?? [], loaded.stays ?? [], loaded.costs ?? [], loaded.adjustments ?? [], loaded.history ?? [], loaded.pieces ?? []];
  const frozen = new Map<string, FrozenIncome & { lockId: string }>();
  const deductions = new Map<string, KeptDeductions>();
  const o2 = new Map<string, FrozenO2 & { lockId: string }>();
  const lockedWithoutRent = new Map<string, string[]>(); // unit -> its months whose income lock keeps no rent
  for (const l of loaded.locks ?? []) {
    const key = `${l.unit_id}|${l.month}`;
    if (l.stage === 'cleaning' || l.stage === 'utilities' || l.stage === 'additional') {
      const k = deductions.get(key) ?? {};
      k[l.stage] = { lockId: l.id, costs: (l.frozen.costs ?? []).map(c => ({ ...c, incurred_on: ymd(c.incurred_on), amount: Number(c.amount) })) };
      deductions.set(key, k);
      continue;
    }
    if (l.stage === 'misc') {
      const m = l.frozen.misc;
      const k = deductions.get(key) ?? {};
      k.misc = { lockId: l.id, misc: { amount: Number(m?.amount ?? 0), exact: Number(m?.exact ?? 0), occupancy: Number(m?.occupancy ?? 0) } };
      deductions.set(key, k);
      continue;
    }
    if (l.stage === 'o2') {
      o2.set(key, { lockId: l.id, adjustments: (l.frozen.adjustments ?? []).map(a => ({ ...a, amount: Number(a.amount) })) });
      continue;
    }
    if (!l.frozen.rent) lockedWithoutRent.set(l.unit_id, [...(lockedWithoutRent.get(l.unit_id) ?? []), l.month]);
    frozen.set(key, {
      lockId: l.id,
      stays: (l.frozen.stays ?? []).map(s => ({
        ...s, check_in: ymd(s.check_in), check_out: ymd(s.check_out), collected_revenue: Number(s.collected_revenue),
        host_payout: s.host_payout == null ? undefined : Number(s.host_payout),
        parts: s.parts?.map(p => ({ check_in: ymd(p.check_in), check_out: ymd(p.check_out), amount: Number(p.amount) })),
      })),
      rent: l.frozen.rent ?? null,
    });
  }
  const historyOf = byUnit(history);
  const piecesOf = new Map<string, PaymentPiece[]>();
  for (const p of pieces) { const l = piecesOf.get(p.reservation_id); if (l) l.push(p); else piecesOf.set(p.reservation_id, [p]); }
  const moveOf = new Map((loaded.moves ?? []).map(m => [m.reservation_id, m]));
  const loadedUnits = new Set(units.map(u => u.id));
  return {
    units: units.map(u => {
      const earlier = historyOf.get(u.id), months = lockedWithoutRent.get(u.id);
      const managed = !!months && (!!u.rent_collected_by || !!earlier?.some(c => c.rent_collected_by));
      return earlier?.length || managed ? { ...u, ...(earlier?.length ? { history: earlier } : {}), ...(managed ? { locked_without_rent: months } : {}) } : u;
    }),
    stays: stays.flatMap(s => {
      const row = { ...s, check_in: ymd(s.check_in), check_out: ymd(s.check_out), collected_revenue: Number(s.collected_revenue), host_payout: Number(s.host_payout) };
      const parts = stayParts(row, piecesOf.get(s.id) ?? []);
      const stay = parts ? { ...row, parts } : row;
      const move = moveOf.get(s.id);
      // A moved booking: each unit loaded takes its own nights, if any fall in the period.
      return move ? splitMovedStay(stay, move).filter(x => loadedUnits.has(x.unit_id) && x.check_in < toExclusive && x.check_out > from) : [stay];
    }),
    costs: costs.map(c => ({ ...c, incurred_on: ymd(c.incurred_on), amount: Number(c.amount), rolled: isLate(c, historyOf.get(c.unit_id)) })),
    adjustments: adjustments.map(a => ({ ...a, amount: Number(a.amount) })),
    frozen, deductions, o2, keptElsewhere: new Set(loaded.kept_elsewhere ?? []),
    ownerStays: (loaded.owner_stays ?? []).map(s => ({ unit_id: s.unit_id, check_in: ymd(s.check_in), check_out: ymd(s.check_out) })),
  };
}

/** Which adjustments go on an owner's statement for `month`.
 *  'open': a statement being generated takes every open one dated up to the month's end that no other statement
 *  holds (a late one rolls into the next statement). 'dated': for history (the year-to-date page), the ones dated
 *  in the month, whatever happened to them since. An adjustment with no unit goes on the owner's first unit. */
export function adjustmentsFor(all: AdjustmentRow[], ownerId: string, month: string, mode: 'open' | 'dated', statementId: string | null, firstUnitId: string | null): AdjustmentRow[] {
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  return all.filter(a => a.owner_id === ownerId && a.occurred_on < endEx && (mode === 'dated'
    ? a.occurred_on >= start
    : a.state === 'open' && (a.statement_id === null || a.statement_id === statementId)))
    .map(a => (a.unit_id ? a : { ...a, unit_id: firstUnitId }));
}

/** Settings the computation reads, with their defaults. */
export async function statementSettings(q: Query): Promise<{ defaultFeePct: number; miscMonthly: number }> {
  const rows = await q<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE key IN ('locale.managementFeePct','finance.default_fee_pct','report.miscChargeMonthly')`);
  const m = new Map(rows.map(r => [r.key, r.value]));
  const fee = Number(m.get('locale.managementFeePct') ?? m.get('finance.default_fee_pct') ?? 25);
  const misc = Number(m.get('report.miscChargeMonthly') ?? 10000);
  return { defaultFeePct: Number.isFinite(fee) ? fee : 25, miscMonthly: Number.isFinite(misc) ? misc : 10000 };
}

/** Every unit's month for one owner set, as the statements screen and the year-to-date page need it. */
export function computeMonth(month: string, inputs: Inputs, settings: { defaultFeePct: number; miscMonthly: number }, mode: 'open' | 'dated', statementIdOf: (ownerId: string) => string | null = () => null): UnitMonth[] {
  const byOwner = new Map<string, UnitRow[]>();
  for (const u of inputs.units) { const l = byOwner.get(u.owner_id); if (l) l.push(u); else byOwner.set(u.owner_id, [u]); }
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  // Each unit is handed its own rows, so a month does not read every row again for every unit.
  const staysOf = byUnit(inputs.stays.filter(s => s.check_in < endEx && s.check_out > start));
  const costsOf = byUnit(inputs.costs.filter(c => deductMonthOf(c) === month));
  const out: UnitMonth[] = [];
  for (const [ownerId, units] of byOwner) {
    const asOf = units.map(u => unitForMonth(u, month));
    // An owner credit or charge with no unit goes on the owner's first unit that has a statement (not a master lease).
    const first = asOf.find(u => modelOf(u) !== 'master_lease') ?? asOf[0];
    let adj = adjustmentsFor(inputs.adjustments, ownerId, month, mode, statementIdOf(ownerId), first?.id ?? null);
    // A statement being built for a month whose O2 is locked takes, for that unit, what the lock kept and nothing else;
    // what the lock kept never lands on another unit too (a no-unit one, when another unit has become the first). Any
    // other open adjustment rolls to the next statement. History ('dated') reads adjustments by their dates.
    // What an O2 lock of another month keeps belongs to that month's statement alone (review: a later month's draft
    // took it, and regenerating the locked month took it back, so the owner could be paid twice).
    if (mode === 'open' && inputs.keptElsewhere?.size) adj = adj.filter(a => !inputs.keptElsewhere!.has(a.id));
    if (mode === 'open' && inputs.o2?.size) {
      const kept = asOf.flatMap(u => inputs.o2?.get(`${u.id}|${month}`)?.adjustments ?? []);
      const lockedUnits = new Set(asOf.filter(u => inputs.o2?.has(`${u.id}|${month}`)).map(u => u.id));
      if (lockedUnits.size) {
        const keptIds = new Set(kept.map(a => a.id));
        adj = [...adj.filter(a => !keptIds.has(a.id) && !lockedUnits.has(a.unit_id ?? '')), ...kept];
      }
    }
    for (const u of asOf) {
      const key = `${u.id}|${month}`;
      const ownerNights = (inputs.ownerStays ?? []).filter(s => s.unit_id === u.id)
        .reduce((n, s) => n + nightsInWindow(ymd(s.check_in), ymd(s.check_out), start, endEx), 0);
      out.push(computeUnitMonth(month, u, termsFor(u, settings.defaultFeePct), staysOf.get(u.id) ?? [], costsOf.get(u.id) ?? [], adj, settings.miscMonthly, inputs.frozen?.get(key), inputs.deductions?.get(key), ownerNights));
    }
  }
  return out;
}

/** PS YGRR: the yearly guarantee a unit's statement works out for `month`: its own, and for a pair's lead the others'
 *  too (grr_units, 0457: "both units combine together and calculate"). */
export function grrAnnualOf(u: UnitRow, month: string, own: number): number {
  if (u.grr_role !== 'lead') return own;
  return own + (u.grr_partners ?? []).reduce((n, p) => {
    const t = termsFor(unitForMonth(p, month), 0);
    return n + (t.model === 'management_yearly_guarantee' ? t.yearlyGuarantee ?? 0 : 0);
  }, 0);
}

/** PS YGRR: the unit's guarantee year for `month` and the guarantee it works out (a pair's lead: the pair's), or null
 *  for any other unit and for the other half of a pair. */
function grrYearOf(u: UnitRow, month: string, settings: { defaultFeePct: number }): { year: ContractYear; annual: number; contractId: string | null; ids: Set<string>; ownerPct: number } | null {
  if (u.grr_role === 'member') return null;
  const asOf = unitForMonth(u, month);
  const t = termsFor(asOf, settings.defaultFeePct);
  if (t.model !== 'management_yearly_guarantee' || !t.yearlyGuarantee) return null;
  const span = ygrrSpan(asOf);
  const year = contractYearOf(month, u.grr_year_from ?? span.from, span.to);
  return year ? { year, annual: grrAnnualOf(u, month, t.yearlyGuarantee), contractId: asOf.contract_id, ids: span.ids, ownerPct: t.ownerPct ?? 0 } : null;
}

let grrTables = false;
/** Whether grr_units and grr_history (0457) exist yet, asked once per isolate until they do. */
async function hasGrrTables(q: Query): Promise<boolean> {
  if (!grrTables) grrTables = !!(await q<{ ok: boolean }>(`SELECT to_regclass('grr_history') IS NOT NULL AND to_regclass('grr_units') IS NOT NULL AS ok`))[0]?.ok;
  return grrTables;
}

/** Puts grr_units (0457) on the units: D-26-13's own guarantee year, and the split pairs' key, role and the other
 *  halves' rows (read for `from` to `to` when they are not among the units, so a pair is never worked out alone).
 *  Units already done (grr_key set) and units with no row come back as they are. */
export async function withGrrUnits(q: Query, units: UnitRow[], from: string, to: string): Promise<UnitRow[]> {
  if (!units.length || units.every(u => u.grr_key !== undefined) || !(await hasGrrTables(q))) return units;
  const rows = await q<{ unit_id: string; grr_key: string; year_starts_on: string | null }>(`
    SELECT g.unit_id, g.grr_key, g.year_starts_on FROM grr_units g
    WHERE g.grr_key IN (SELECT grr_key FROM grr_units WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)))`, JSON.stringify(units.map(u => u.id)));
  if (!rows.length) return units.map(u => ({ ...u, grr_key: u.grr_key ?? u.id }));
  const byKey = new Map<string, string[]>();
  for (const r of rows) byKey.set(r.grr_key, [...(byKey.get(r.grr_key) ?? []), r.unit_id].sort());
  const have = new Map(units.map(u => [u.id, u]));
  const missing = [...new Set(units.flatMap(u => { const r = rows.find(x => x.unit_id === u.id); return r ? byKey.get(r.grr_key)!.filter(id => !have.has(id)) : []; }))];
  if (missing.length) for (const u of (await loadInputs(q, `${from}-01`, monthEndExclusive(to), { unitIds: missing })).units) have.set(u.id, { ...u, grr_key: u.id });
  return units.map(u => {
    const r = rows.find(x => x.unit_id === u.id);
    if (!r) return { ...u, grr_key: u.grr_key ?? u.id };
    const ids = byKey.get(r.grr_key)!;
    const base = { ...u, grr_key: r.grr_key, grr_year_from: r.year_starts_on };
    if (ids.length < 2) return base;
    return ids[0] === u.id
      ? { ...base, grr_role: 'lead' as const, grr_partners: ids.slice(1).map(id => have.get(id)).filter((x): x is UnitRow => !!x).map(p => ({ ...p, grr_key: r.grr_key, grr_role: 'member' as const })) }
      : { ...base, grr_role: 'member' as const };
  });
}

/** The split pairs among some units (grr_units, 0457): key -> unit ids, first the lead. Empty before 0457. */
export async function grrPairs(q: Query, unitIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!unitIds.length || !(await hasGrrTables(q))) return out;
  const rows = await q<{ unit_id: string; grr_key: string }>(`
    SELECT unit_id, grr_key FROM grr_units WHERE grr_key IN (SELECT grr_key FROM grr_units WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)))`, JSON.stringify(unitIds));
  for (const r of rows) out.set(r.grr_key, [...(out.get(r.grr_key) ?? []), r.unit_id].sort());
  for (const [k, ids] of out) if (ids.length < 2) out.delete(k);
  return out;
}

/** The others' shares this month for each pair lead among the units (grr_partner_share), worked out from `inputs`
 *  where the other half is loaded, otherwise from its own read. */
async function withPartnerShares(q: Query, units: UnitRow[], inputs: Inputs, month: string, settings: { defaultFeePct: number; miscMonthly: number }): Promise<UnitRow[]> {
  const leads = units.filter(u => u.grr_role === 'lead' && u.grr_partners?.length);
  if (!leads.length) return units;
  const partners = leads.flatMap(u => u.grr_partners!);
  const loaded = new Set(inputs.units.map(u => u.id));
  const here = partners.filter(p => loaded.has(p.id)), away = partners.filter(p => !loaded.has(p.id));
  const plain = (l: UnitRow[]) => l.map(p => ({ ...p, grr_role: 'member' as const, grr_last_total: undefined }));
  const of = new Map<string, UnitMonth>();
  if (here.length) for (const r of computeMonth(month, { ...inputs, units: plain(here) }, settings, 'dated')) of.set(r.unitId, r);
  if (away.length) {
    const own = await loadInputs(q, `${month}-01`, monthEndExclusive(month), { unitIds: away.map(p => p.id) });
    for (const r of computeMonth(month, { ...own, units: plain(own.units) }, settings, 'dated')) of.set(r.unitId, r);
  }
  const sum = (u: UnitRow, k: 'ownerShare' | 'net' | 'operatorShare') => (u.grr_partners ?? []).reduce((n, p) => n + (of.get(p.id)?.[k] ?? 0), 0);
  return units.map(u => (u.grr_role === 'lead'
    ? { ...u, grr_partner_share: sum(u, 'ownerShare'), grr_partner_net: sum(u, 'net'), grr_partner_operator: sum(u, 'operatorShare') } : u));
}

type GrrData = {
  inputs: Inputs;
  stored: { unit_id: string; month: string; payout_before_adjustments: number; top_up: number | null }[];
  lines: { unit_id: string; month: string; statement_id: string; line_type: string; amount: number }[];
  o2: { unit_id: string; statement_id: string; amount: number }[];
  /** grr_history (0457): finance's trackers, by grr_key. */
  history: { grr_key: string; month: string; share: number; received: number }[];
};

/** What grrHistory reads for some units over [from, to): the bookings and costs, the statements made here, the owner
 *  workbook's statements with the O2 they took, and finance's trackers (grr_history). Five queries. */
async function loadGrrData(q: Query, units: UnitRow[], from: string, to: string): Promise<GrrData> {
  const unitIds = [...new Set(units.flatMap(u => [u.id, ...(u.grr_partners ?? []).map(p => p.id)]))];
  const keys = JSON.stringify([...new Set(units.map(u => u.grr_key ?? u.id))]);
  const ids = JSON.stringify(unitIds), a = `${from}-01`, b = `${to}-01`;
  const [inputs, stored, lines, o2, history] = await Promise.all([
    loadInputs(q, a, b, { unitIds }),
    q<GrrData['stored'][number]>(`
      SELECT su.unit_id, substr(s.period_start, 1, 7) AS month, su.payout_before_adjustments, su.top_up FROM statement_units su JOIN owner_statements s ON s.id = su.statement_id
      WHERE su.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND s.period_start >= ? AND s.period_start < ?`, ids, a, b),
    q<GrrData['lines'][number]>(`
      SELECT l.unit_id, substr(s.period_start, 1, 7) AS month, l.statement_id, l.line_type, l.amount FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id
      WHERE s.source = 'owner_workbook' AND l.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND s.period_start >= ? AND s.period_start < ?`, ids, a, b),
    q<GrrData['o2'][number]>(`
      SELECT a.unit_id, a.statement_id, a.amount FROM owner_adjustments a JOIN owner_statements s ON s.id = a.statement_id
      WHERE s.source = 'owner_workbook' AND a.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND s.period_start >= ? AND s.period_start < ?`, ids, a, b),
    hasGrrTables(q).then(ok => (ok ? q<GrrData['history'][number]>(`
      SELECT grr_key, month, share, received FROM grr_history WHERE grr_key IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND month >= ? AND month < ?`, keys, from, to) : [])),
  ]);
  return { inputs, stored, lines, o2, history };
}

/** PS YGRR: each earlier month of the guarantee year as the tracker reads it (grrTracker.ts), for some units and one
 *  month, by unit. A month before the ERP worked the guarantee out (GRR_MONTHLY_FROM) that finance's tracker covers
 *  (grr_history) is taken from the tracker as it is. Otherwise a month with a statement keeps what that statement paid
 *  the owner before O2: one made here (statement_units: the share and any top-up), or one from the owner workbook (its
 *  lines less the O2 it took; the share from its income and deductions, the operator's share rounded, or, with no
 *  breakdown, shareOfPaid). A month with no statement is worked out here and topped up by the rule. A pair's lead adds
 *  the other halves' months to its own; the other halves are left out. Months under another contract are left out,
 *  but not those of the same guarantee years (ygrrSpan). Units must have been through withGrrUnits. `data`: already
 *  loaded for these units from at least their years' first months (computeMonthsWithYearToDate). */
export async function grrHistory(q: Query, units: UnitRow[], month: string, settings: { defaultFeePct: number; miscMonthly: number }, data?: GrrData): Promise<Map<string, { year: ContractYear; annual: number; months: GrrMonth[]; lastTotal: number }>> {
  units = await withGrrUnits(q, units, month, month);
  const out = new Map<string, { year: ContractYear; annual: number; months: GrrMonth[]; lastTotal: number }>();
  const todo = units.map(u => ({ u, g: grrYearOf(u, month, settings) })).filter((x): x is { u: UnitRow; g: NonNullable<ReturnType<typeof grrYearOf>> } => !!x.g);
  const earlier = todo.filter(x => x.g.year.fromMonth < month);
  for (const x of todo) if (x.g.year.fromMonth >= month) out.set(x.u.id, { year: x.g.year, annual: x.g.annual, months: [], lastTotal: 0 });
  if (!earlier.length) return out;
  const d = data ?? await loadGrrData(q, earlier.map(x => x.u), earlier.map(x => x.g.year.fromMonth).sort()[0], month);
  // Each month worked out once for all these units, and only when some unit needs it (no statement that month).
  const plain = earlier.flatMap(x => [x.u, ...(x.u.grr_partners ?? [])]).map(u => ({ ...u, grr_role: 'member' as const, grr_last_total: undefined }));
  const computed = new Map<string, UnitMonth[]>();
  const shareOf = (m: string, unitId: string) => {
    if (!computed.has(m)) computed.set(m, computeMonth(m, { ...d.inputs, units: plain }, settings, 'dated'));
    return computed.get(m)!.find(r => r.unitId === unitId)?.ownerShare ?? 0;
  };
  /** One unit's month as its statements have it (no tracker row). */
  const unitMonth = (u: UnitRow, m: string, g: NonNullable<ReturnType<typeof grrYearOf>>, last: number): GrrMonth => {
    const st = d.stored.find(r => r.unit_id === u.id && r.month === m);
    const wb = d.lines.filter(r => r.unit_id === u.id && r.month === m);
    if (st) {
      const paid = Number(st.payout_before_adjustments);
      return { month: m, share: paid - Number(st.top_up ?? 0), received: paid };
    }
    if (wb.length) {
      const sids = new Set(wb.map(r => r.statement_id));
      const received = wb.reduce((n, r) => n + Number(r.amount), 0) - d.o2.filter(a => a.unit_id === u.id && sids.has(a.statement_id)).reduce((n, a) => n + Number(a.amount), 0);
      const income = wb.filter(r => r.line_type === 'gross' || r.line_type === 'expense').reduce((n, r) => n + Number(r.amount), 0);
      // A month under an earlier contract of the same guarantee years (terms changed from a later month) at its own %.
      const asOf = unitForMonth(u, m);
      const pct = asOf.contract_id !== g.contractId && g.ids.has(asOf.contract_id ?? '') ? termsFor(asOf, settings.defaultFeePct).ownerPct ?? g.ownerPct : g.ownerPct;
      const share = wb.some(r => r.line_type === 'gross')
        ? income - roundSen((income * (100 - pct)) / 100)
        : shareOfPaid(received, last, grrEarned(m, g.year, g.annual), shareOf(m, u.id));
      return { month: m, share, received };
    }
    // Before the monthly rule, a month with no statement had no top-up from here: the owner had the share.
    const share = shareOf(m, u.id);
    return m < GRR_MONTHLY_FROM ? { month: m, share, received: share } : { month: m, share };
  };
  for (const { u, g } of earlier) {
    const months: GrrMonth[] = [];
    let last = 0;
    for (let m = g.year.fromMonth; m < month; m = nextMonth(m, 1)) {
      // Months under another contract are left out, but not those of the same guarantee years (ygrrSpan).
      if (!g.ids.has(unitForMonth(u, m).contract_id ?? '')) continue;
      const kept = m < GRR_MONTHLY_FROM ? d.history.find(r => r.grr_key === (u.grr_key ?? u.id) && r.month === m) : undefined;
      let x: GrrMonth;
      if (kept) x = { month: m, share: Number(kept.share), received: Number(kept.received) };
      else {
        x = unitMonth(u, m, g, last);
        for (const p of u.grr_partners ?? []) {
          const y = unitMonth(p, m, g, last);
          x = { month: m, share: x.share + y.share, ...(x.received != null || y.received != null ? { received: (x.received ?? x.share) + (y.received ?? y.share) } : {}) };
        }
      }
      months.push(x);
      last = grrRows(g.year, g.annual, months).filter(r => r.owner != null).pop()?.owner ?? 0;
    }
    out.set(u.id, { year: g.year, annual: g.annual, months, lastTotal: last });
  }
  return out;
}

/** PS YGRR: puts on every yearly-guarantee unit what the owner has received before `month` in the guarantee year
 *  (grr_last_total), so computeMonth can top up to the guarantee earned so far; on a pair's lead, the other halves'
 *  shares this month too. Other units come back unchanged but for grr_units (withGrrUnits). */
export async function withYearToDate(q: Query, inputs: Inputs, month: string, settings: { defaultFeePct: number; miscMonthly: number }): Promise<Inputs> {
  const units = await withGrrUnits(q, inputs.units, month, month);
  const history = await grrHistory(q, units, month, settings);
  const withTotals = units.map(u => (history.has(u.id) ? { ...u, grr_last_total: history.get(u.id)!.lastTotal } : u));
  return { ...inputs, units: await withPartnerShares(q, withTotals, inputs, month, settings) };
}

/** computeMonth ('dated') with withYearToDate for several months at once (the Dashboard's months), same figures as
 *  calling the two month by month. */
export async function computeMonthsWithYearToDate(q: Query, inputs: Inputs, months: string[], settings: { defaultFeePct: number; miscMonthly: number }): Promise<Map<string, UnitMonth[]>> {
  months = [...months].sort();
  const all = await withGrrUnits(q, inputs.units, months[0], months[months.length - 1]);
  // The yearly-guarantee units' history, loaded once from the earliest guarantee year any of these months is in.
  const yearly = all.filter(u => months.some(m => grrYearOf(u, m, settings)));
  const from = yearly.flatMap(u => months.map(m => grrYearOf(u, m, settings)?.year.fromMonth).filter((x): x is string => !!x)).sort()[0];
  const data = yearly.length && from && from < months[months.length - 1] ? await loadGrrData(q, yearly, from, months[months.length - 1]) : undefined;
  const out = new Map<string, UnitMonth[]>();
  for (const month of months) {
    const history = yearly.length ? await grrHistory(q, yearly, month, settings, data) : new Map();
    const units = await withPartnerShares(q, all.map(u => (history.has(u.id) ? { ...u, grr_last_total: history.get(u.id)!.lastTotal } : u)), inputs, month, settings);
    out.set(month, computeMonth(month, { ...inputs, units }, settings, 'dated'));
  }
  return out;
}
