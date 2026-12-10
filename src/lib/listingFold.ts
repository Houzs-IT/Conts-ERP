/** One unit let under two listings (units.parent_unit_id: SKYLINE A-47-12 (2) is the second listing of A-47-12, chew
 *  10 Dec 2026: the same unit, only listed twice). The Unit report shows it as one row, the main listing's:
 *
 *  - its occupancy is the unit's: both listings' nights over the month's days (November 2026: 21 + 5 = 26 of 30 nights,
 *    86.67%, not 70.00% and 16.67%);
 *  - its owner payout is worked out once, over both, as the statement does when the two share one guarantee (grr_units,
 *    0464): the owner's share 2,610.20 + 796.14 = 3,406.34 is above the RM 3,100 minimum, so no top-up, not
 *    3,100.00 + 796.14;
 *  - a lock on the row locks every listing in it (unitIds), and the drawer marks each line with its listing.
 *
 *  The owner's share stays each listing's own, rounded on its own and added up (o1Sen), so the row pays what the statement
 *  pays to the sen. A month where more than one listing has its own owner base (a guarantee or a rent each: October 2026,
 *  paid as two units) keeps a row per listing, since one row cannot pay two minimums. So does a listing whose main
 *  listing is not on the report, or that has another owner or another kind of contract. */
import { ITEM_KEYS, overallFigures, type OverallInput, type ReportItems } from './ownerOverall';
import { STAGES, type Stage } from './lockStages';

type Lock = { by: string; at: string };

/** What the fold reads on a Unit report row (functions/api/portfolio/owner-report.ts). */
export interface ListingRow extends OverallInput {
  unitId: string; ownerId?: string; code: string; group: string;
  steps?: Stage[]; locks?: Partial<Record<Stage, Lock>>; toConfirm?: number; hints?: Partial<Record<Stage, string>>;
  lateItems?: { label: string; amount: number }[]; items?: ReportItems | null;
  /** The units (listings) a folded row stands for, its main listing first; absent on a row of one. */
  unitIds?: string[];
  /** The folded listings' codes, in the same order as unitIds. */
  listings?: string[];
}

/** The rows with each second listing folded into its main listing's row. `parentOf`: a second listing's main listing. */
export function foldListings<T extends ListingRow>(rows: readonly T[], parentOf: ReadonlyMap<string, string>): T[] {
  const byId = new Map(rows.map(r => [r.unitId, r]));
  const extra = new Map<string, T[]>();
  for (const r of rows) {
    const leadId = parentOf.get(r.unitId);
    const lead = leadId ? byId.get(leadId) : undefined;
    if (!lead || lead.ownerId !== r.ownerId || lead.contract !== r.contract || lead.group !== r.group) continue;
    extra.set(lead.unitId, [...(extra.get(lead.unitId) ?? []), r]);
  }
  for (const [leadId, others] of extra) {
    // One row pays one owner base: two listings with a minimum or a rent each stay two rows.
    if ([byId.get(leadId)!, ...others].filter(r => r.ltGrr !== 0).length > 1) extra.delete(leadId);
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
  return {
    ...lead,
    unitIds: all.map(r => r.unitId), listings: all.map(r => r.code),
    revenue: add(r => r.revenue), cleaning: add(r => r.cleaning), utilities: add(r => r.utilities),
    electricity: add(r => r.electricity), water: add(r => r.water), internet: add(r => r.internet), sewerage: add(r => r.sewerage),
    additional: add(r => r.additional), misc: add(r => r.misc), ltGrr: add(r => r.ltGrr), topUp: add(r => r.topUp), o2: add(r => r.o2),
    late: add(r => r.late), nights: add(r => r.nights), days: Math.max(...all.map(r => r.days)),
    o1Sen: add(r => overallFigures(r).o1),
    grrTracker: all.find(r => r.grrTracker)?.grrTracker ?? lead.grrTracker,
    steps, locks, hints, items, toConfirm: add(r => r.toConfirm),
    lateItems: all.flatMap(r => r.lateItems ?? []),
  };
}
