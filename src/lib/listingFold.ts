/** One unit let under two listings (units.parent_unit_id: SKYLINE A-47-12 (2) is the second listing of A-47-12, chew
 *  10 Dec 2026: the same unit, only listed twice). The unit reports show it as one unit, the main listing's: the Unit
 *  report's Monthly (foldListings) and Yearly (foldYearlyRows) views, and Unit P&L (foldPnlRows).
 *
 *  - Its occupancy is the unit's: both listings' nights over the month's days (November 2026: 21 + 5 = 26 of 30 nights,
 *    86.67%, not 70.00% and 16.67%).
 *  - Its owner base is what the statement pays for the two (foldedOwnerBase). From November 2026 they share one
 *    guarantee (grr_units, 0464): the owner's shares 2,610.20 + 796.14 = 3,406.34 are above the one RM 3,100 minimum, so
 *    no top-up (the report showed 3,100.00 + 796.14). Before, each listing had its own minimum and was paid on its own
 *    (October 2026: 3,100.00 each, 6,200.00).
 *  - On Monthly a lock on the row locks every listing in it (unitIds), and the drawer marks each line with its listing.
 *
 *  A listing with another owner, or on another kind of contract that month, stays a row of its own. */
import { ITEM_KEYS, overallFigures, type OverallInput, type ReportItems } from './ownerOverall';
import { STAGES, type Stage } from './lockStages';
import { ownerShareOf as yearlyShare, type YearlyRow } from './yearlyReport';
import { ownerShareOf as pnlShare, type UnitMonthInput } from './unitPnl';

type Lock = { by: string; at: string };
type Contract = 'PS' | 'LT' | 'MANAGE' | 'RTR';

/** "2 listings" beside a unit that stands for two listings; empty for a unit of one. */
export const listingsNote = (u: { listings?: readonly string[] }): string => ((u.listings?.length ?? 0) > 1 ? `${u.listings!.length} listings` : '');

/** What the owner is paid before O2 for one unit's listings together, from each listing's owner share (O1) and its
 *  minimum (LT: its rent). A fixed rent is the listings' rents added up. A profit share with a minimum on more than one
 *  listing pays each its own, the higher of its share and its minimum (October 2026); with one minimum, that minimum is
 *  the unit's (grr_units leaves the second listing none), so it is set against the shares together (November 2026). With
 *  none, a share the statement pays below zero (`ownerBaseSen` on the listing's row) keeps the two together below it. */
export function foldedOwnerBase(contract: Contract, parts: readonly { o1: number; ltGrr: number; ownerBaseSen?: number }[]): number {
  const sum = (pick: (p: { o1: number; ltGrr: number }) => number) => parts.reduce((n, p) => n + pick(p), 0);
  if (contract !== 'PS') return sum(p => p.ltGrr);
  const minimums = parts.filter(p => p.ltGrr !== 0).length;
  if (minimums > 1) return sum(p => Math.max(p.o1, p.ltGrr));
  if (!minimums && parts.some(p => p.ownerBaseSen !== undefined)) return sum(p => p.o1);
  return Math.max(sum(p => p.o1), sum(p => p.ltGrr));
}

/* ------------------------------------------------------------------ Monthly ------------------------------------ */

/** What the fold reads on a Monthly row (functions/api/portfolio/owner-report.ts). */
export interface ListingRow extends OverallInput {
  unitId: string; ownerId?: string; code: string; group: string; rentIn?: number;
  steps?: Stage[]; locks?: Partial<Record<Stage, Lock>>; toConfirm?: number; hints?: Partial<Record<Stage, string>>;
  lateItems?: { label: string; amount: number }[]; items?: ReportItems | null;
  /** The units (listings) a folded row stands for, its main listing first; absent on a row of one. */
  unitIds?: string[];
  /** The folded listings' codes, in the same order as unitIds. */
  listings?: string[];
}

/** The month's rows with each second listing folded into its main listing's row. `parentOf`: a second listing's main
 *  listing. A second listing whose main listing is not on the report stays as it is. */
export function foldListings<T extends ListingRow>(rows: readonly T[], parentOf: ReadonlyMap<string, string>): T[] {
  const byId = new Map(rows.map(r => [r.unitId, r]));
  const extra = new Map<string, T[]>();
  for (const r of rows) {
    const leadId = parentOf.get(r.unitId);
    const lead = leadId ? byId.get(leadId) : undefined;
    if (!lead || lead.ownerId !== r.ownerId || lead.contract !== r.contract || lead.group !== r.group) continue;
    extra.set(lead.unitId, [...(extra.get(lead.unitId) ?? []), r]);
  }
  if (!extra.size) return [...rows];
  const folded = new Set([...extra.values()].flat().map(r => r.unitId));
  return rows.filter(r => !folded.has(r.unitId)).map(r => (extra.has(r.unitId) ? fold(r, extra.get(r.unitId)!) : r));
}

function fold<T extends ListingRow>(lead: T, others: T[]): T {
  const all = [lead, ...others];
  const add = (pick: (r: T) => number | undefined) => all.reduce((n, r) => n + (pick(r) ?? 0), 0);
  // The steps any listing is on; a step reads locked when every listing on it is locked, as the latest lock.
  const steps = STAGES.filter(s => all.some(r => r.steps?.includes(s)));
  const locks: Partial<Record<Stage, Lock>> = {};
  for (const s of steps) {
    const on = all.filter(r => r.steps?.includes(s));
    const held = on.map(r => r.locks?.[s]).filter((l): l is Lock => !!l);
    if (held.length === on.length) locks[s] = held.reduce((a, b) => (b.at > a.at ? b : a));
  }
  const hints: Partial<Record<Stage, string>> = {};
  for (const s of STAGES) {
    const said = all.filter(r => r.hints?.[s]).map(r => ({ code: r.code, text: r.hints![s]! }));
    if (said.length) hints[s] = said.length === 1 ? said[0].text : said.map(x => `${x.code}: ${x.text}`).join(' ');
  }
  // Each line in the drawer says which listing it is from.
  const items = all.some(r => r.items)
    ? Object.fromEntries(ITEM_KEYS.map(k => [k, all.flatMap(r => (r.items?.[k] ?? []).map(x => ({ ...x, note: x.note ? `${r.code} · ${x.note}` : r.code })))])) as ReportItems
    : lead.items;
  // O1 as the statement works it: each listing's share rounded on its own, added up.
  const parts = all.map(r => ({ o1: overallFigures(r).o1, ltGrr: r.ltGrr, ownerBaseSen: r.ownerBaseSen }));
  return {
    ...lead,
    unitIds: all.map(r => r.unitId), listings: all.map(r => r.code),
    revenue: add(r => r.revenue), rentIn: add(r => r.rentIn), cleaning: add(r => r.cleaning), utilities: add(r => r.utilities),
    electricity: add(r => r.electricity), water: add(r => r.water), internet: add(r => r.internet), sewerage: add(r => r.sewerage),
    additional: add(r => r.additional), misc: add(r => r.misc), ltGrr: add(r => r.ltGrr), topUp: add(r => r.topUp), o2: add(r => r.o2),
    late: add(r => r.late), nights: add(r => r.nights), days: Math.max(...all.map(r => r.days)),
    ...(all.some(r => r.agentSen) ? { agentSen: add(r => r.agentSen) } : {}),
    o1Sen: parts.reduce((n, p) => n + p.o1, 0), ownerBaseSen: foldedOwnerBase(lead.contract, parts),
    grrTracker: all.find(r => r.grrTracker)?.grrTracker ?? lead.grrTracker,
    steps, locks, hints, items, toConfirm: add(r => r.toConfirm),
    lateItems: all.flatMap(r => r.lateItems ?? []),
  };
}

/* ------------------------------------------------------------ Yearly and Unit P&L ------------------------------------ */

/** Rows by unit and month with each second listing's row merged into its main listing's row of the same month (the main
 *  listing's first). A month with only the second listing's row is the main listing's. A month whose rows are on
 *  different kinds of contract (`same`) is left as it is. */
function foldMonths<T extends { unitId: string; month: string; contract: Contract }>(
  rows: readonly T[], parentOf: ReadonlyMap<string, string>, same: (a: T, b: T) => boolean, merge: (rows: T[]) => T,
): T[] {
  if (!parentOf.size) return [...rows];
  const leadOf = (r: T) => parentOf.get(r.unitId) ?? r.unitId;
  const groups = new Map<string, T[]>();
  for (const r of rows) groups.set(`${leadOf(r)}|${r.month}`, [...(groups.get(`${leadOf(r)}|${r.month}`) ?? []), r]);
  return [...groups.values()].flatMap(g => {
    const leadId = leadOf(g[0]);
    if (g.length === 1) return [g[0].unitId === leadId ? g[0] : { ...g[0], unitId: leadId }];
    if (g.some(r => !same(r, g[0]))) return g;
    const ordered = [...g.filter(r => r.unitId === leadId), ...g.filter(r => r.unitId !== leadId)];
    return [{ ...merge(ordered), unitId: leadId }];
  });
}

const sumOf = <T>(rows: readonly T[]) => (pick: (r: T) => number | undefined) => rows.reduce((n, r) => n + (pick(r) ?? 0), 0);

/** The Yearly view's rows (functions/api/finance/yearly-report.ts) with each second listing in its main listing. */
export function foldYearlyRows(rows: readonly YearlyRow[], parentOf: ReadonlyMap<string, string>): YearlyRow[] {
  return foldMonths(rows, parentOf, (a, b) => a.contract === b.contract && a.group === b.group, all => {
    const [lead] = all, add = sumOf(all);
    return {
      ...lead,
      revenue: add(r => r.revenue), cleaning: add(r => r.cleaning), electricity: add(r => r.electricity), water: add(r => r.water),
      internet: add(r => r.internet), sewerage: add(r => r.sewerage), additional: add(r => r.additional), misc: add(r => r.misc),
      ltGrr: add(r => r.ltGrr), o2: add(r => r.o2), nights: add(r => r.nights), days: Math.max(...all.map(r => r.days)),
      late: add(r => r.late), cleanerCost: add(r => r.cleanerCost),
      ownerBaseSen: foldedOwnerBase(lead.contract, all.map(r => ({ o1: yearlyShare(r), ltGrr: r.ltGrr, ownerBaseSen: r.ownerBaseSen }))),
    };
  });
}

/** Unit P&L's rows (functions/api/finance/unit-pnl.ts) with each second listing in its main listing. */
export function foldPnlRows(rows: readonly UnitMonthInput[], parentOf: ReadonlyMap<string, string>): UnitMonthInput[] {
  return foldMonths(rows, parentOf, (a, b) => a.contract === b.contract, all => {
    const [lead] = all, add = sumOf(all);
    return {
      ...lead,
      guestPaid: add(r => r.guestPaid), guestPaidMissing: all.some(r => r.guestPaidMissing), gross: add(r => r.gross),
      cleaning: add(r => r.cleaning), electricity: add(r => r.electricity), water: add(r => r.water), internet: add(r => r.internet),
      sewerage: add(r => r.sewerage), other: add(r => r.other), misc: add(r => r.misc), ltGrr: add(r => r.ltGrr),
      nights: add(r => r.nights), days: Math.max(...all.map(r => r.days)), recordOnlyElectricity: add(r => r.recordOnlyElectricity),
      late: add(r => r.late), companyPaid: add(r => r.companyPaid),
      ownerBaseSen: foldedOwnerBase(lead.contract, all.map(r => ({ o1: pnlShare(r), ltGrr: r.ltGrr, ownerBaseSen: r.ownerBaseSen }))),
    };
  });
}
