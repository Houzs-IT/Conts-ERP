/** The yearly unit report (PLAN-yearly-report.md): the staff sheet "REPORT JAN-DEC", one grid per figure with units down
 *  and months across. Every figure follows the Overall unit report's rule (ownerOverall.ts overallFigures; the test checks
 *  they agree, as unitPnl.ts does, so this file stays loadable by node); the only extra is what we pay cleaners.
 *  Amounts are sen. */

import type { ReportGroup } from './ownerOverall';

export interface YearlyRow {
  /** The unit's kind that month and its staff code (Monthly's grouping, functions/_lib/unitReport.ts). */
  unitId: string; month: string; group: ReportGroup; contractCode: string | null; contract: 'LT' | 'PS';
  revenue: number; cleaning: number; electricity: number; water: number; internet: number; sewerage: number;
  additional: number; misc: number; ownerPct: number; ltGrr: number; o2: number; nights: number; days: number;
  /** The company's share of late changes to an earlier, locked month that counts this month (part 2b). 0 when absent. */
  late?: number;
  /** What The Conts paid cleaners for the cleans finished on the unit that month. */
  cleanerCost: number;
  /** The owner base the statement pays when it is not the rule's own: two listings as one unit (listingFold.ts
   *  foldedOwnerBase), or from November 2026 a share below zero with no minimum (functions/_lib/unitReport.ts
   *  baseBelowZero). Absent: the higher of the owner's share and the minimum (PS), or the rent (LT). */
  ownerBaseSen?: number;
}

/** Choices the owner has not made yet (29 Oct 2026); each is one switch here, and the page says which are on. */
export interface ReportRules {
  /** Owner payout counts the owner's credits and charges (O2), as the Overall unit report column does. */
  ownerPayoutIncludesO2: boolean;
  /** Fixed-rent (LT) units charge the owner for cleaning. Off: the company carries it, so the owner is charged nothing. A
   *  managed unit let by the month (an LT row in the MANAGE group) takes it off the rent it pays the owner, whatever this says. */
  ltOwnerPaysCleaning: boolean;
}
export const REPORT_RULES: ReportRules = { ownerPayoutIncludesO2: true, ltOwnerPaysCleaning: false };

/** The sheet's order. */
export const BLOCKS = [
  { key: 'revenue', label: 'Earnings' },
  { key: 'gp', label: 'Gross profit' },
  { key: 'payout', label: 'Owner payout' },
  { key: 'company', label: 'The Conts' },
  { key: 'late', label: 'The Conts: late changes' },
  { key: 'electricity', label: 'Electric' },
  { key: 'water', label: 'Water' },
  { key: 'sewerage', label: 'Indah Water' },
  { key: 'internet', label: 'Wi-Fi' },
  { key: 'cleanerCost', label: 'Cleaning: cleaner charges The Conts' },
  { key: 'cleaningOwner', label: 'Cleaning: The Conts charges owner' },
  { key: 'cleaningEarned', label: 'Cleaning: what we earn' },
] as const;
export type BlockKey = typeof BLOCKS[number]['key'];
export type Figures = Record<BlockKey, number>;

/** To the sen, halves away from zero (ownerOverall.ts roundSen). */
const roundSen = (x: number): number => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

const gpOf = (r: YearlyRow): number => r.revenue - (r.cleaning + r.electricity + r.water + r.internet + r.sewerage + r.additional + r.misc);
/** PS: the owner's share of GP (O1); LT: 0. */
export const ownerShareOf = (r: YearlyRow): number => (r.contract === 'PS' ? roundSen((gpOf(r) * r.ownerPct) / 100) : 0);

export function figures(r: YearlyRow, rules: ReportRules = REPORT_RULES): Figures {
  const gp = gpOf(r);
  const ownerBase = r.ownerBaseSen ?? (r.contract === 'PS' ? Math.max(ownerShareOf(r), r.ltGrr) : r.ltGrr);
  const cleaning = r.contract === 'LT' && r.group !== 'MANAGE' && !rules.ltOwnerPaysCleaning ? 0 : r.cleaning;
  return {
    revenue: r.revenue, gp, payout: ownerBase + (rules.ownerPayoutIncludesO2 ? r.o2 : 0), company: gp - ownerBase + (r.late ?? 0), late: r.late ?? 0,
    electricity: r.electricity, water: r.water, sewerage: r.sewerage, internet: r.internet,
    cleanerCost: r.cleanerCost, cleaningOwner: cleaning, cleaningEarned: cleaning - r.cleanerCost,
  };
}

/** A month cell is null when the unit has no figures that month (it shows as a dash, not as a zero). */
export type Cells = (number | null)[];
export interface BlockGrid { key: BlockKey; label: string; units: Record<string, Cells>; totals: Cells }

const add = (a: number | null, b: number | null): number | null => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
/** The Total column: months added up, null when the unit has nothing in any month. */
export const rowTotal = (cells: Cells): number | null => cells.reduce<number | null>(add, null);

/** One grid per block over the given months (12 for a year). A unit with no row in a month is null there. */
export function pivot(rows: readonly YearlyRow[], months: readonly string[], rules: ReportRules = REPORT_RULES): BlockGrid[] {
  const col = new Map(months.map((m, i) => [m, i]));
  const grids: BlockGrid[] = BLOCKS.map(b => ({ key: b.key, label: b.label, units: {}, totals: months.map(() => null) }));
  for (const r of rows) {
    const i = col.get(r.month);
    if (i === undefined) continue;
    const f = figures(r, rules);
    for (const g of grids) {
      const cells = (g.units[r.unitId] ??= months.map(() => null));
      cells[i] = add(cells[i] ?? null, f[g.key]);
      g.totals[i] = add(g.totals[i] ?? null, f[g.key]);
    }
  }
  return grids;
}
