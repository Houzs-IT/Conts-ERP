/** The Profit and loss · Rental page's split by contract type (finance, 18 Dec 2026, the P&L design), from the Unit
 *  report's own rows and figures (overallFigures), so a month's totals are the ones the Unit report shows:
 *    PS  income = Operator share (Gain / Loss, before the agent's cut)
 *    LT  income = Net Reservation Income (GP);  cost = Owner payout
 *    R2R income = Net Income (GP);              cost = Owner payout
 *  LM (listing management) comes from the ledger, not from here. Own use and No contract are not part of the split.
 *  Amounts in sen. */
import { overallFigures, type OverallInput, type ReportGroup } from './ownerOverall';

export interface RentalSplit {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
}

export const emptySplit = (): RentalSplit => ({ ps: { income: 0, units: 0 }, lt: { income: 0, cost: 0, units: 0 }, r2r: { income: 0, cost: 0, units: 0 } });

/** One month's split from the Unit report's rows (each its inputs and its group). */
export function rentalSplitOf(rows: readonly (OverallInput & { group: ReportGroup })[]): RentalSplit {
  const s = emptySplit();
  for (const row of rows) {
    const f = overallFigures(row);
    if (row.group === 'PS') { s.ps.income += f.gainLoss; s.ps.units++; }
    else if (row.group === 'LT') { s.lt.income += f.gp; s.lt.cost += f.payout; s.lt.units++; }
    else if (row.group === 'RTR') { s.r2r.income += f.gp; s.r2r.cost += f.payout; s.r2r.units++; }
  }
  return s;
}

/** Months added together (the page shows a period as one total). */
export function addSplits(list: readonly RentalSplit[]): RentalSplit {
  const s = emptySplit();
  for (const x of list) {
    s.ps.income += x.ps.income; s.ps.units += x.ps.units;
    s.lt.income += x.lt.income; s.lt.cost += x.lt.cost; s.lt.units += x.lt.units;
    s.r2r.income += x.r2r.income; s.r2r.cost += x.r2r.cost; s.r2r.units += x.r2r.units;
  }
  return s;
}
