/** The Profit and loss · Rental page's split by contract type (finance, 18 Dec 2026, the P&L design), from the Unit
 *  report's own rows and figures (overallFigures), so a month's totals are the ones the Unit report shows:
 *    PS  income = Operator share (Gain / Loss, before the agent's cut)
 *    LT  income = Net Reservation Income (GP);  cost = Owner payout
 *    R2R income = Net Income (GP);              cost = Owner payout
 *  LM (listing management) comes from the ledger, not from here. Own use and No contract are not part of the split.
 *  Amounts in sen.
 *
 *  `cleaning`: the cleaning charged to these units, already taken off their income above. The ledger books no such cost in
 *  Rental (the cleaners' pay is the Cleaning team's), so the page names it when it compares itself with the ledger.
 *
 *  `rentUnits`: every LT and R2R unit. Finance books any tenant's rent on one ledger account, the one LM reads (550-0060),
 *  so the engine asks whose rent each line is: an LT or R2R unit's is not listing management's. It counts once (finance,
 *  21 Dec 2026): `counted` says the split already has the unit's rent: a rent to rent's from its contract, a long-term
 *  let's from these same ledger lines (functions/_lib/unitReport.ts tenantRent). */
import { overallFigures, type OverallInput, type ReportGroup } from './ownerOverall';

export interface RentUnit { unitId: string; type: 'lt' | 'r2r'; counted: boolean }
export interface RentalSplit {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
  cleaning: number;
  rentUnits: RentUnit[];
}

/** What the split reads on a Unit report row. `rentIn`: the part of its revenue that is the rent from its tenants (a rent
 *  to rent's by its contract, a long-term let's as received). `unitIds`: a row standing for one unit's two listings
 *  (listingFold.ts). */
export type SplitRow = OverallInput & { group: ReportGroup; unitId: string; unitIds?: readonly string[]; rentIn?: number };

const TYPE: Partial<Record<ReportGroup, 'lt' | 'r2r'>> = { LT: 'lt', RTR: 'r2r' };

/** One month's split from the Unit report's rows. */
export function rentalSplitOf(rows: readonly SplitRow[]): RentalSplit {
  const s: RentalSplit = { ps: { income: 0, units: 0 }, lt: { income: 0, cost: 0, units: 0 }, r2r: { income: 0, cost: 0, units: 0 }, cleaning: 0, rentUnits: [] };
  for (const row of rows) {
    const type = TYPE[row.group];
    if (!type && row.group !== 'PS') continue;
    const f = overallFigures(row);
    s.cleaning += f.cleaning;
    if (!type) { s.ps.income += f.gainLoss; s.ps.units++; continue; }
    s[type].income += f.gp; s[type].cost += f.payout; s[type].units++;
    for (const unitId of row.unitIds ?? [row.unitId]) s.rentUnits.push({ unitId, type, counted: !!row.rentIn });
  }
  return s;
}
