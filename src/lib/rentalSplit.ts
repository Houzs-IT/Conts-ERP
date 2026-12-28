/** The Profit and loss · Rental page's Records side, by contract type, from the Unit report's own rows (overallFigures), so
 *  each figure is the one the report shows, added up. What Rental earns is the operator's income, with the income and the
 *  costs that lead to it above (chew, 22 Dec 2026), so a column is
 *
 *    income - cleaning - utilities - additional - misc - (ownerBase + topUp - rentBack) + late = Operator income
 *
 *  the report's Operator share / Rent Income, before the agent's cut. The page is
 *  engine/frontend/src/conts/profitAndLoss.ts.
 *
 *  An owner's credits and charges (O2) are the owner's own money and are in no column, but for two kinds that are the
 *  company's and that the report has under O2 alone (o2Kind):
 *    rentBack   a long-term unit's rent taken back from another owner: it comes off LT's rent to owners (chew agreed on
 *               22 Dec 2026);
 *    late       a late change to a locked month of a unit whose owner is paid a fixed rent (LT, R2R): all of it is the
 *               company's, and the report's Late changes has only what a share leaves the company.
 *  A charge that takes back a payment of the company's own comes off that payment's account on the page, and a credit for a
 *  cost the owner paid goes onto it, so the ones that may be are listed (`o2`), with their words: the engine finds the
 *  payment, or the kind the words name (engine/backend/src/conts/owner-o2.ts).
 *
 *  Units kept for the company's own use and units with no contract that month are in no column (`leftOut` counts them).
 *  Amounts in sen. */
import { overallFigures, type OverallInput, type ReportGroup } from './ownerOverall';
import { isCarryRef } from './carryOver';

export const RENTAL_COLUMNS = ['ps', 'lt', 'lm', 'r2r'] as const;
export type RentalColumn = typeof RENTAL_COLUMNS[number];
/** Where a unit's month goes on the page: its contract type's column, or none of them. */
export type UnitPlace = RentalColumn | 'own' | 'none';
export const PLACE_OF: Record<ReportGroup, UnitPlace> = { PS: 'ps', LT: 'lt', MANAGE: 'lm', RTR: 'r2r', OWN: 'own', NONE: 'none' };
const isColumn = (p: UnitPlace | undefined): p is RentalColumn => !!p && p !== 'own' && p !== 'none';

export interface ColumnFigures {
  income: number; cleaning: number; utilities: number; additional: number; misc: number;
  ownerBase: number; topUp: number; rentBack: number; late: number;
}
export interface RentalSplit {
  columns: Record<RentalColumn, ColumnFigures>;
  leftOut: { own: number; none: number };
  /** The columns' additional deductions, charge by charge (expense id to amount): the engine tells a contractor's repair,
   *  which is Maintenance's income, from the rest. */
  additional: Record<string, number>;
  /** The owners' credits and charges that may be for a payment, on any unit: a charge is below zero. */
  o2: { id: string; unitId: string; amount: number; text: string }[];
}

/** What the split reads on a Unit report row. `unitIds`: a row standing for one unit's two listings (listingFold.ts). */
export type SplitRow = OverallInput & { group: ReportGroup; unitId: string; unitIds?: readonly string[] };
/** An owner credit or charge as the month's report takes it, a charge below zero. `fromBill`: made from a utility bill.
 *  `lockedAs`: on a late change, the unit's kind in the locked month it is of. */
export interface OwnerItem { id: string; unitId: string; amount: number; description: string; reference?: string | null; fromBill?: boolean; lockedAs?: ReportGroup }
export interface UnitCost { id: string; unitId: string; amount: number }

const LONG_TERM_RENT = /^\s*(o2:)?\s*long[ -]?term rent/i;

/** What an owner credit or charge is to the page:
 *    settled   counted already: a utility bill's (the bill is in Utilities, or its owner's own part is on neither side), a
 *              share's late change (the row's late), a final month put right (that month's own figures follow it), a balance
 *              carried on (carryOver.ts: what it is of is in the month it is from);
 *    late, rentBack   the company's own money, as above;
 *    other     anything else, listed for the engine. */
export function o2Kind(a: Pick<OwnerItem, 'description' | 'reference' | 'fromBill' | 'lockedAs'>): 'settled' | 'late' | 'rentBack' | 'other' {
  if (a.fromBill || a.reference?.startsWith('final-unlock:') || isCarryRef(a.reference)) return 'settled';
  if (a.reference?.startsWith('stage-lock:')) return a.lockedAs === 'LT' || a.lockedAs === 'RTR' ? 'late' : 'settled';
  return LONG_TERM_RENT.test(a.description) ? 'rentBack' : 'other';
}

const nothing = (): ColumnFigures => ({ income: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, ownerBase: 0, topUp: 0, rentBack: 0, late: 0 });

/** One month's split: from the report's rows, its owner credits and charges, and its additional deductions one by one. */
export function rentalSplitOf(rows: readonly SplitRow[], o2: readonly OwnerItem[], costs: readonly UnitCost[]): RentalSplit {
  const s: RentalSplit = { columns: { ps: nothing(), lt: nothing(), lm: nothing(), r2r: nothing() }, leftOut: { own: 0, none: 0 }, additional: {}, o2: [] };
  const placeOf = new Map<string, UnitPlace>();
  for (const row of rows) {
    const place = PLACE_OF[row.group];
    for (const id of row.unitIds ?? [row.unitId]) placeOf.set(id, place);
    if (!isColumn(place)) { s.leftOut[place]++; continue; }
    const f = overallFigures(row), c = s.columns[place];
    c.income += f.revenue; c.cleaning += f.cleaning; c.utilities += f.utilities; c.additional += f.additional; c.misc += f.misc;
    c.ownerBase += f.ownerBase; c.topUp += f.topUp; c.late += f.late;
  }
  for (const a of o2) {
    const kind = o2Kind(a), place = placeOf.get(a.unitId);
    if (kind === 'rentBack') s.columns.lt.rentBack -= a.amount;
    else if (kind === 'late') { if (isColumn(place)) s.columns[place].late -= a.amount; }
    else if (kind === 'other') s.o2.push({ id: a.id, unitId: a.unitId, amount: a.amount, text: a.description });
  }
  for (const c of costs) if (isColumn(placeOf.get(c.unitId))) s.additional[c.id] = (s.additional[c.id] ?? 0) + c.amount;
  return s;
}
