import type { ReportGroup } from './ownerOverall';

export interface YearlyRow {
  unitId: string; month: string; group: ReportGroup; contractCode: string | null; contract: 'LT' | 'PS';
  revenue: number; cleaning: number; electricity: number; water: number; internet: number; sewerage: number;
  additional: number; misc: number; ownerPct: number; ltGrr: number; o2: number; nights: number; days: number;
  late?: number;
  cleanerCost: number;
  ownerBaseSen?: number;
}

export interface ReportRules {
  ownerPayoutIncludesO2: boolean;
  ltOwnerPaysCleaning: boolean;
}
export const REPORT_RULES: ReportRules = { ownerPayoutIncludesO2: true, ltOwnerPaysCleaning: false };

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

const roundSen = (x: number): number => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

const gpOf = (r: YearlyRow): number => r.revenue - (r.cleaning + r.electricity + r.water + r.internet + r.sewerage + r.additional + r.misc);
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

export type Cells = (number | null)[];
export interface BlockGrid { key: BlockKey; label: string; units: Record<string, Cells>; totals: Cells }

const add = (a: number | null, b: number | null): number | null => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
export const rowTotal = (cells: Cells): number | null => cells.reduce<number | null>(add, null);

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
