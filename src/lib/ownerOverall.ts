/** The overall owner report (the owner workbook's overall report sheet): every derived figure of one unit's month, worked out in
 *  one place so the table, the totals, the KPI strip and the drawer never recompute anything themselves. Amounts are
 *  in sen. Checked against all 114 rows of the September 2026 sheet.
 *
 *    total deduction = cleaning + utilities + additional + misc
 *    GP              = revenue - total deduction
 *    PS: O1 = GP x owner %, owner base = the higher of O1 and GRR
 *    LT: owner base = LT (owner % and O1 unused)
 *    owner payout    = owner base + top-up + O2
 *    gain/loss       = GP - owner base - top-up + late (O2 is passed straight to the owner and does not change it; late is
 *                      the company's share of changes to an earlier, locked month that counts this month: part 2b)
 *    agent           = PS: GP x the contract's agent %, never below 0 (the owner workbook's A PAYOUT, a guarantee
 *                      top-up included); LT: 0, or a managed unit's agent part of the rent. Part 3, spec call 12.
 *    company         = gain/loss - agent, so the two always add up to gain/loss
 *
 *  `contract` picks the formula: PS for a share, LT for a fixed owner base (a long-term let's or a managed unit's part of
 *  the rent, a GRR or master lease rent). The report groups rows by income model, ReportGroup. */

/** Occupancy to 2 decimals, as the miscellaneous charge is worked out (RM 100 x 74.19% = RM 74.19), so the two match. */
export const occupancyLabel = (pct: number): string => `${pct.toFixed(2)}%`;

export type Contract = 'LT' | 'PS';

/** PS: Package A, B and D. LT: Package C. OWN: a showroom or warehouse the company keeps for its own use, its owner
 *  paid a rent like a long-term let (chew, 1 Dec 2026). NONE: a unit with no contract for the month, listed so its income is not
 *  lost while the contract is still to be added (owner, 19 Nov 2026); its owner payout is not worked out. */
export type ReportGroup = 'PS' | 'LT' | 'RTR' | 'MANAGE' | 'OWN' | 'NONE';
export const REPORT_GROUPS: readonly ReportGroup[] = ['PS', 'LT', 'MANAGE', 'RTR', 'OWN', 'NONE'];
export const GROUP_NAME: Record<ReportGroup, string> = {
  PS: 'Profit sharing', LT: 'Long term', RTR: 'Rent to rent', MANAGE: 'Listing management', OWN: 'Own use', NONE: 'No contract',
};
/** What the LT / GRR column holds for the group. */
export const OWNER_BASE_NAME: Record<ReportGroup, string> = {
  PS: 'GRR (guaranteed minimum)', LT: "Owner's part of the rent", RTR: 'Rent to owner', MANAGE: "Owner's part of the rent",
  OWN: 'Rent to owner', NONE: 'No contract yet (all shown as the owner part)',
};

/** The words for income, deductions, what is left and the company's part, by kind (owner, 19 Nov 2026): stays are
 *  Reservation income; a tenant's rent (listing management, rent to rent) is Rental income. What is left is Net ... Income. */
export type ReportView = ReportGroup | 'all';
export interface ReportWords { income: string; deduction: string; net: string; result: string; company: string }
export function reportWords(view: ReportView): ReportWords {
  const kind = view === 'MANAGE' || view === 'RTR' ? 'Rental' : view === 'all' || view === 'OWN' ? '' : 'Reservation';
  // The company's part (owner, 19 Nov 2026): on a share it is Management Income (its Operator share before the agent); on a
  // unit the company trades and pays the owner a fixed rent it is the rent income it makes: LT / RTR Rent Income. A unit
  // kept for its own use earns nothing: what is left is its cost (Own use cost).
  const fee = view === 'PS' || view === 'MANAGE';
  const rent = view === 'LT' ? 'LT Rent Income' : view === 'RTR' ? 'RTR Rent Income' : view === 'OWN' ? 'Own use cost' : view === 'NONE' ? 'Company Income' : null;
  const result = fee ? 'Operator share' : rent ?? 'Operator share / Rent Income';
  const company = fee ? 'Management Income' : rent ?? 'Management Income / Rent Income';
  return kind
    ? { income: `${kind} Income`, deduction: `${kind} Deduction`, net: `Net ${kind} Income`, result, company }
    : { income: 'Income', deduction: 'Deduction', net: 'Net Income', result, company };
}

/** What is in a unit's amounts, listed in the Unit report's drawer (chew, 3 Dec 2026: open the drawer's lines to see
 *  all the income, deductions and so on): each stay (or the month's rent), each charge, the misc charge and each owner
 *  adjustment, as the row adds them up. `on` is the day (a stay's check-in), `to` a stay's check-out; amounts in sen, a deduction
 *  positive, an owner adjustment signed. `pieces`: on a stay the month cuts, what its part of the month is worked out from. */
export interface ReportItem {
  on?: string; to?: string; label: string; note?: string; amount: number; pieces?: StayPiece[];
  /** On a stay: its booking, which the drawer opens to move the stay's income to another unit. */
  stayId?: string;
  /** On a stay whose guest moved to another unit part way through: this unit's part of it. */
  moved?: ItemMoved;
}
/** A stay whose guest moved between units (the Unit report's Move to another unit): `side` 'from' is the unit they left,
 *  'to' the unit they moved to; `otherCode` the other unit; `nights` and `amount` this unit's share of the whole stay's
 *  `stayNights` and `stayAmount` (sen). */
export interface ItemMoved { side: 'from' | 'to'; otherCode: string; movedOn: string; nights: number; amount: number; stayNights: number; stayAmount: number }
/** "Moved to C-20-08 on 10/11" or "Moved from B-31-02 on 10/11". */
export const movedText = (m: ItemMoved, day: (d: string) => string): string =>
  `${m.side === 'from' ? 'Moved to' : 'Moved from'} ${m.otherCode} on ${day(m.movedOn)}`;
const nightsFrom = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5));
/** A moved stay's income by unit, as the statement splits it (functions/_lib/ownerStatement.ts splitMovedStay): the unit
 *  left takes its nights' share rounded to the sen, the unit moved to the rest, so the two add up to the amount. */
export function moveSplit(amount: number, checkIn: string, movedOn: string, checkOut: string): { nights: number; amount: number }[] {
  const all = nightsFrom(checkIn, checkOut), before = nightsFrom(checkIn, movedOn);
  const first = all ? Math.round((amount * before) / all) : 0;
  return [{ nights: before, amount: first }, { nights: all - before, amount: amount - first }];
}
/** "RM 1,943.04 × 4/12 nights = RM 647.68": this unit's share of a moved stay. */
export const movedCalc = (m: ItemMoved, money: (sen: number) => string): string =>
  `${money(m.stayAmount)} × ${m.nights}/${m.stayNights} ${m.stayNights === 1 ? 'night' : 'nights'} = ${money(m.amount)}`;
export const ITEM_KEYS = ['income', 'cleaning', 'electricity', 'water', 'internet', 'sewerage', 'additional', 'misc', 'o2'] as const;
export type ItemKey = typeof ITEM_KEYS[number];
export type ReportItems = Record<ItemKey, ReportItem[]>;

/** One payment of a stay the month cuts: its whole amount (sen), its nights in the month and all the nights it covers. A
 *  stay's part of the month is each payment times its nights in the month over all its nights (ownerStatement.ts
 *  computeUnitMonth). Most stays are one payment over the whole stay; a long stay the owner workbook paid in monthly
 *  instalments has one per instalment. */
export interface StayPiece { amount: number; nights: number; of: number }

/** "RM 414.57 × 1/3 nights": how a cut stay's part of the month is worked out, from its whole amount (chew, 3 Dec 2026:
 *  on a stay the month cuts, show the original amount or the sum). A stay paid in instalments shows each, joined by
 *  "+". `money` writes an amount in sen (format.ts rm). */
export const stayCalc = (pieces: readonly StayPiece[], money: (sen: number) => string): string =>
  pieces.map(p => `${money(p.amount)} × ${p.nights}/${p.of} ${p.of === 1 ? 'night' : 'nights'}`).join(' + ');

export interface OverallInput {
  contract: Contract;
  revenue: number; cleaning: number; utilities: number; additional: number; misc: number;
  /** The utilities total split by bill; sewerage is Indah Water. */
  electricity: number; water: number; internet: number; sewerage: number;
  /** PS only: the owner's percentage of GP (80 for 80%). */
  ownerPct: number;
  /** PS only: the operator's share is rounded and the owner has the rest (PS YGRR from November 2026, as its statement works
   *  it: 3,869.86 x 25% = 967.465, so 967.47 and 2,902.39), not the owner's share rounded. Left out: the owner's is rounded. */
  operatorRounds?: boolean;
  /** PS only: the agent's percentage of GP (10 for 10%), part of the operator's share; 0 when the contract has none. */
  agentPct?: number;
  /** LT, a managed unit let by the month: the agent's part of our fee (sen), its % of the rent. Absent: none. */
  agentSen?: number;
  /** LT: the fixed monthly rent. PS: the monthly guaranteed minimum (GRR), 0 when there is none. */
  ltGrr: number;
  /** PS, a row standing for one unit's two listings (listingFold.ts): O1 as the statement works it, each listing's share
   *  rounded on its own and added up, which can be a sen off GP x owner % on the two together. Absent: GP x owner %. */
  o1Sen?: number;
  /** The owner base when the rule below does not give what the statement pays: a row standing for one unit's two listings
   *  (listingFold.ts foldedOwnerBase), or from November 2026 an O1 below zero with no minimum to cover it (functions/_lib/
   *  unitReport.ts baseBelowZero). Absent: the higher of O1 and the minimum (PS), or the rent (LT). */
  ownerBaseSen?: number;
  o2: number;
  /** PS YGRR: the top-up the guarantee tracker pays the owner this month (sen), on top of the owner base; 0 when absent. */
  topUp?: number;
  /** PS YGRR: the tracker's guarantee earned so far in the contract year and what the owner had before this month (sen), for the drawer. */
  grrTracker?: { earned: number; before: number; from: string } | null;
  /** The company's share (sen) of late changes to an earlier month whose income or deductions were locked, counted
   *  this month (owner statement close part 2b, chew's choice A). 0 when absent. */
  late?: number;
  nights: number; days: number;
}

export interface OverallFigures extends OverallInput {
  late: number; topUp: number;
  deductions: number; gp: number; o1: number; ownerBase: number; payout: number; gainLoss: number;
  /** Gain / Loss split: the agent's part and what the company keeps (agent + company = gainLoss). */
  agent: number; company: number;
  /** Percent, 0-100. */
  occupancy: number;
  revPerNight: number;
  /** Percent of revenue; 0 when there is no revenue. */
  margin: number;
  /** The revenue at which gain/loss would be zero. */
  breakEven: number;
}

/** To the sen, halves away from zero (as the statements round: 2,647.45 x 85% = 2,250.33). */
const roundSen = (x: number): number => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

export function overallFigures(i: OverallInput): OverallFigures {
  const deductions = i.cleaning + i.utilities + i.additional + i.misc;
  const gp = i.revenue - deductions;
  const o1 = i.contract !== 'PS' ? 0 : i.o1Sen ?? (i.operatorRounds ? gp - roundSen((gp * (100 - i.ownerPct)) / 100) : roundSen((gp * i.ownerPct) / 100));
  const ownerBase = i.ownerBaseSen ?? (i.contract === 'PS' ? Math.max(o1, i.ltGrr) : i.ltGrr);
  const late = i.late ?? 0, topUp = i.topUp ?? 0;
  const gainLoss = gp - ownerBase - topUp + late;
  const agent = i.contract === 'PS' ? Math.max(0, roundSen((gp * (i.agentPct ?? 0)) / 100)) : i.agentSen ?? 0;
  return {
    ...i, late, topUp, deductions, gp, o1, ownerBase,
    payout: ownerBase + topUp + i.o2,
    gainLoss, agent, company: gainLoss - agent,
    occupancy: i.days ? (i.nights / i.days) * 100 : 0,
    revPerNight: i.nights ? Math.round(i.revenue / i.nights) : 0,
    margin: i.revenue ? (gp / i.revenue) * 100 : 0,
    breakEven: deductions + i.ltGrr,
  };
}

/** The columns that add up across units. */
export const SUMMED = ['revenue', 'cleaning', 'utilities', 'electricity', 'water', 'internet', 'sewerage', 'additional', 'misc', 'deductions', 'gp', 'ltGrr', 'o1', 'topUp', 'o2', 'late',
  'ownerBase', 'payout', 'gainLoss', 'agent', 'company', 'breakEven', 'nights', 'days'] as const;
export type Summed = typeof SUMMED[number];

export interface OverallTotals extends Record<Summed, number> {
  units: number; losing: number;
  /** Booked nights over available nights, not an average of the units' percentages. */
  occupancy: number; revPerNight: number; margin: number;
}

export function overallTotals(rows: readonly OverallFigures[]): OverallTotals {
  const t = Object.fromEntries(SUMMED.map(k => [k, rows.reduce((n, r) => n + r[k], 0)])) as Record<Summed, number>;
  return {
    ...t, units: rows.length, losing: rows.filter(r => r.gainLoss < 0).length,
    occupancy: t.days ? (t.nights / t.days) * 100 : 0,
    revPerNight: t.nights ? Math.round(t.revenue / t.nights) : 0,
    margin: t.revenue ? (t.gp / t.revenue) * 100 : 0,
  };
}
