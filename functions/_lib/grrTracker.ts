/**
 * Package D (PS YGRR, "Split + yearly minimum"): the Guaranteed Rent Subsidy Tracker, as on finance's own statements
 * (SKYLINE-D4903A, October 2026). The yearly guarantee is earned month by month, a part month by its days, and the
 * owner is topped up at once whenever what they have received in the contract year falls short of what is earned so
 * far. A top-up is never taken back, and O2 (owner credits and charges) stays outside the guarantee.
 *   GRR Monthly   the guarantee earned from the contract year's first day to the month's last day
 *   Before GRR    Last Month Total (the owner's total so far) + this month's share
 *   Owner         the larger of the two: the owner's total after this month
 *   Subsidy       Owner - Before GRR: this month's top-up
 * The contract year runs from the contract's own start day for a year (21 Jun 2026 to 20 Jun 2027), cut short by the
 * contract's end; a new year starts again from 0, on the first day of the month after the anniversary month.
 * Pure: no imports, so the PDF sample script and the statement engine can both use it.
 */

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
export const addMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
};
const addYears = (day: string, n: number) => `${Number(day.slice(0, 4)) + n}${day.slice(4, 10)}`;
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const roundSen = (x: number) => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

export interface ContractYear { from: string; to: string; fromMonth: string; toMonth: string }

export function contractYearOf(month: string, startsOn: string | null, endsOn: string | null): ContractYear | null {
  if (!startsOn) return null;
  const start = startsOn.slice(0, 10), end = endsOn ? endsOn.slice(0, 10) : null;
  const first = `${month}-01`, last = `${month}-${pad(daysIn(month))}`;
  if (last < start || (end && first > end)) return null;
  let k = 0;
  while (addYears(start, k + 1) <= first) k++;
  let from = addYears(start, k);
  if (k > 0 && from.slice(8, 10) !== '01') from = `${addMonth(from.slice(0, 7), 1)}-01`;
  let to = dayBefore(addYears(start, k + 1));
  if (end && end < to) to = end;
  return { from, to, fromMonth: from.slice(0, 7), toMonth: to.slice(0, 7) };
}

export function grrEarned(month: string, year: ContractYear, annual: number): number {
  const monthly = annual / 12;
  let total = 0;
  for (let m = year.fromMonth; m <= month && m <= year.toMonth; m = addMonth(m, 1)) {
    const d = daysIn(m), a = m === year.fromMonth ? Number(year.from.slice(8, 10)) : 1, b = m === year.toMonth ? Number(year.to.slice(8, 10)) : d;
    total += (monthly * (b - a + 1)) / d;
  }
  return roundSen(total);
}

export interface GrrMonth { month: string; share: number; received?: number | null }
export interface GrrRow { month: string; monthlyRental: number | null; grrMonthly: number; lastTotal: number | null; beforeGrr: number | null; owner: number | null; subsidy: number | null }

/** The tracker's rows from the year's first month to its last; months not given (still to come) show the guarantee
 *  only. A paid month's subsidy is what was paid over the share. A sen either way is rounding, not a top-up or a
 *  claw-back (September 2026 paid D-49-03A 4,415.84 on a share of 4,415.83): the share stands. */
export function grrRows(year: ContractYear, annual: number, months: GrrMonth[]): GrrRow[] {
  const by = new Map(months.map(m => [m.month, m]));
  const rows: GrrRow[] = [];
  let total = 0, open = true;
  for (let m = year.fromMonth; m <= year.toMonth; m = addMonth(m, 1)) {
    const grrMonthly = grrEarned(m, year, annual);
    const x = open ? by.get(m) : undefined;
    if (!x) { open = false; rows.push({ month: m, monthlyRental: null, grrMonthly, lastTotal: null, beforeGrr: null, owner: null, subsidy: null }); continue; }
    const lastTotal = total, beforeGrr = lastTotal + x.share;
    const subsidy = x.received != null ? (x.received - x.share > 1 ? x.received - x.share : 0) : Math.max(0, grrMonthly - beforeGrr);
    total = beforeGrr + subsidy;
    rows.push({ month: m, monthlyRental: x.share, grrMonthly, lastTotal: rows.length ? lastTotal : null, beforeGrr, owner: total, subsidy });
  }
  return rows;
}

export function shareOfPaid(received: number, lastTotal: number, grrMonthly: number, computedShare: number): number {
  return lastTotal + received > grrMonthly ? received : Math.min(computedShare, received);
}

export function grrSummary(rows: GrrRow[], month: string) {
  const r = rows.find(x => x.month === month);
  if (!r || r.beforeGrr == null) return null;
  return { cumulative: r.grrMonthly, receivedToDate: r.beforeGrr, topUp: r.subsidy ?? 0 };
}
