import { date, monthLabel, plural, rm } from './format';

/** A unit's own cleaning price changed from a day that has begun (chew, 8 Dec 2026: an "Effective from" that may be in
 *  the past, so a price corrected late reaches the cleans already charged; VINCE's RM 100.00 on D-15-05 and D-45-12 left
 *  their November charges at RM 110.00). The rules live here and in PUT /api/housekeeping/unit-prices, which works the
 *  change out in full and, for a preview (dryRun), undoes it:
 *  - every clean of the type on the unit whose own day (the day chargeClean prices it on) is on or after the day, and
 *    whose charge to the owner is not what the price list now gives it, takes the new price: its charge and its job;
 *  - a charge on a month whose owner statement is final stays as it is, and is listed;
 *  - a charge that would change on a month whose Cleaning is locked (Unit report) stops the whole change: unlock first;
 *  - the cleaner's pay of a finished clean is never changed. */

/** One charged clean as the server reads it: its charge, its job and the owner price the list gives it now (null: none). */
export interface RepriceCandidate { expenseId: string; taskId: string; day: string; deductMonth: string; amount: number; taskAmount: number | null; price: number | null }
/** A charge that changes (or would, were its month not final): `was` and `now` in sen. */
export interface RepriceLine { expenseId: string; taskId: string; day: string; deductMonth: string; was: number; now: number }
export interface RepricePlan {
  change: RepriceLine[];
  /** Charges left as they are: their owner statement is final. */
  final: RepriceLine[];
  /** Months (YYYY-MM) whose Cleaning is locked and would change: the change is refused until they are unlocked. */
  locked: string[];
  /** Cleans the price list gives no owner price: they keep their charge. */
  noPrice: number;
  /** Jobs whose charge is already the new price but whose own amount is not: the job is set to it, no money moves. */
  jobsOnly: { taskId: string; now: number }[];
}
/** What the preview (and the save) answers: the plan, the day, and the unit's own prices it replaces (dated after the
 *  day, up to today). */
export interface RepricePreview extends RepricePlan { effectiveFrom: string; replaces: string[] }

export function planReprice(candidates: readonly RepriceCandidate[], finalMonths: ReadonlySet<string>, lockedMonths: ReadonlySet<string>): RepricePlan {
  const plan: RepricePlan = { change: [], final: [], locked: [], noPrice: 0, jobsOnly: [] };
  const locked = new Set<string>();
  for (const c of candidates) {
    if (c.price == null) { plan.noPrice++; continue; }
    if (c.amount === c.price) {
      if (c.taskAmount !== c.price && !finalMonths.has(c.deductMonth)) plan.jobsOnly.push({ taskId: c.taskId, now: c.price });
      continue;
    }
    const line: RepriceLine = { expenseId: c.expenseId, taskId: c.taskId, day: c.day, deductMonth: c.deductMonth, was: c.amount, now: c.price };
    if (finalMonths.has(c.deductMonth)) { plan.final.push(line); continue; }
    plan.change.push(line);
    if (lockedMonths.has(c.deductMonth)) locked.add(c.deductMonth);
  }
  plan.locked = [...locked].sort();
  return plan;
}

const months = (lines: readonly RepriceLine[]): [string, number][] => {
  const n = new Map<string, number>();
  for (const l of lines) n.set(l.deductMonth, (n.get(l.deductMonth) ?? 0) + 1);
  return [...n].sort(([a], [b]) => a.localeCompare(b));
};
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const one = (values: number[]) => (new Set(values).size === 1 ? values[0] : null);

/** The change in words, for the confirm step and the toast: `lines` to show, `blocked` when it cannot be saved. */
export function repriceSummary(p: RepricePreview): { lines: string[]; blocked: string | null; difference: number } {
  const lines: string[] = [];
  const difference = p.change.reduce((n, l) => n + l.now - l.was, 0);
  if (p.change.length) {
    const first = [...p.change].sort((a, b) => a.day.localeCompare(b.day))[0].day;
    const was = one(p.change.map(l => l.was)), now = one(p.change.map(l => l.now));
    const each = was != null && now != null ? `${rm(was)} to ${rm(now)} each` : now != null ? `to ${rm(now)} each` : 'to the new price';
    const total = difference === 0 ? 'the same in all' : `${rm(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} for the owner in all`;
    lines.push(`${plural(p.change.length, 'charged cleaning job')} from ${date(first)} change ${each}: ${total}.`);
    lines.push(`By month: ${listed(months(p.change).map(([m, n]) => `${monthLabel(m, { long: true })} ${n}`))}.`);
  } else {
    lines.push('No cleaning job already charged from that day changes.');
  }
  if (p.final.length) {
    lines.push(`${plural(p.final.length, 'charge')} in ${listed(months(p.final).map(([m]) => monthLabel(m, { long: true })))} ${p.final.length === 1 ? 'stays' : 'stay'} as ${p.final.length === 1 ? 'it is' : 'they are'}: that owner statement is final.`);
  }
  if (p.noPrice) lines.push(`${plural(p.noPrice, 'cleaning job')} ${p.noPrice === 1 ? 'has' : 'have'} no owner price on the list, so ${p.noPrice === 1 ? 'it keeps its' : 'they keep their'} charge.`);
  if (p.replaces.length) lines.push(`It replaces the unit's own ${p.replaces.length === 1 ? 'price' : 'prices'} from ${listed(p.replaces.map(d => date(d)))}.`);
  lines.push("The cleaner's pay of finished cleaning jobs stays as it was.");
  const blocked = p.locked.length
    ? `${listed(p.locked.map(m => monthLabel(m, { long: true })))} ${p.locked.length === 1 ? 'has' : 'have'} Cleaning locked for this unit on the Unit report. Unlock ${p.locked.length === 1 ? 'it' : 'them'} first, then save again.`
    : null;
  return { lines, blocked, difference };
}
