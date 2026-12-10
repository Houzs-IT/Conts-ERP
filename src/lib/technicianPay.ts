import { priceOn, type TaskPrice } from './maintenanceTaskTypes';

/** Technician pay (stage 6 of the task flow; chew, 9-10 Dec 2026), the office's monthly report: never on the phone (only the
 *  office sees it) and not payroll.
 *  - A job pays the technician pay of its kind on Maintenance > Job list, at the price in force on the day he finished
 *    it (ended_at, MYT). A check that ended in Need outsource is a finished job too, and pays.
 *  - Every Pass key job pays the Pass key kind's pay, whether it came from a booking or was added by hand.
 *  - A job with a helper ("Big item + helper") is split equally between the two.
 *  - A problem handed to the office pays one Check item per technician, unit and day, however many problems he hands
 *    over there that day, on top of any other job there. Only problems handed over from 10 Dec 2026 carry who handed
 *    them over: the older reports stay ordinary jobs for whoever picks them up.
 *  - A job with no kind, or a kind with no technician pay on that day, is counted, never guessed: the office picks the
 *    kind in the job and management sets the prices on the job list. */

/** A kind as the report prices it: its name and every dated price. */
export interface PayKind { id: string; name: string; prices: readonly TaskPrice[] }

/** A job a technician finished: `day` is the MYT day of ended_at. A Pass key job carries the Pass key kind. */
export interface FinishedJob {
  id: string; day: string; title: string;
  technicianId: string | null; helperId: string | null; kindId: string | null;
  unitId: string | null; unitNumber: string | null; propertyName: string | null;
  /** Contractor jobs made from it by Need outsource. */
  outsourced: number;
}

/** A problem a technician handed to the office: `day` is the MYT day he reported it. */
export interface HandOver {
  id: string; day: string; title: string; technicianId: string | null;
  unitId: string | null; buildingId: string | null; unitNumber: string | null; propertyName: string | null;
}

export type PayStatus = 'paid' | 'no_price' | 'no_kind';

/** One line of a technician's month: a job (his share of it), or one Check for the problems he handed over at a unit
 *  on a day. */
export interface PayLine {
  key: string; technicianId: string; type: 'job' | 'check'; day: string;
  /** The job, or the first problem handed over; `issueIds` every one. */
  issueId: string; issueIds: string[];
  title: string; unitNumber: string | null; propertyName: string | null;
  kindName: string | null;
  /** His share in sen, or null when it is not known (no kind, or no technician pay that day). */
  pay: number | null; status: PayStatus;
  /** The other technician on a job with a helper; `helped`: he was the helper. */
  splitWith: string | null; helped: boolean;
  outsourced: number; problems: number;
}

/** A share of `pay` sen for each of `n` people, the first ones taking the odd sen so the shares add up to it. */
export function splitPay(pay: number, n: number): number[] {
  if (n <= 1) return [pay];
  const base = Math.floor(pay / n);
  return Array.from({ length: n }, (_, k) => base + (k < pay - base * n ? 1 : 0));
}

function priced(kind: PayKind | null, day: string): { pay: number | null; status: PayStatus } {
  if (!kind) return { pay: null, status: 'no_kind' };
  const techPay = priceOn(kind.prices, day)?.techPay ?? null;
  return techPay == null ? { pay: null, status: 'no_price' } : { pay: techPay, status: 'paid' };
}

const byDay = (a: PayLine, b: PayLine) => a.day.localeCompare(b.day) || `${a.propertyName} ${a.unitNumber}`.localeCompare(`${b.propertyName} ${b.unitNumber}`, 'en', { numeric: true })
  || a.type.localeCompare(b.type) || a.key.localeCompare(b.key);

/** Every line of the month: the finished jobs and the hand-over Checks. `checkKind` is Check item, the kind a hand-over
 *  pays as. */
export function payLines(jobs: readonly FinishedJob[], handOvers: readonly HandOver[], kinds: ReadonlyMap<string, PayKind>, checkKind: PayKind | null): PayLine[] {
  const lines: PayLine[] = [];
  for (const j of jobs) {
    const people = [...new Set([j.technicianId, j.helperId].filter((p): p is string => !!p))];
    if (!people.length) continue;
    const kind = j.kindId ? kinds.get(j.kindId) ?? null : null;
    const { pay, status } = priced(kind, j.day);
    const shares = pay == null ? people.map(() => null) : splitPay(pay, people.length);
    people.forEach((person, k) => lines.push({
      key: `job:${j.id}:${person}`, technicianId: person, type: 'job', day: j.day, issueId: j.id, issueIds: [j.id],
      title: j.title, unitNumber: j.unitNumber, propertyName: j.propertyName, kindName: kind?.name ?? null, pay: shares[k], status,
      splitWith: people.length > 1 ? people.find(p => p !== person) ?? null : null, helped: person === j.helperId && person !== j.technicianId,
      outsourced: j.outsourced, problems: 0,
    }));
  }
  const checks = new Map<string, PayLine>();
  for (const h of handOvers) {
    if (!h.technicianId) continue;
    const place = h.unitId ?? (h.buildingId ? `building:${h.buildingId}` : `job:${h.id}`);
    const key = `check:${h.technicianId}:${place}:${h.day}`;
    const line = checks.get(key);
    if (line) { line.issueIds.push(h.id); line.problems++; continue; }
    const { pay, status } = priced(checkKind, h.day);
    checks.set(key, {
      key, technicianId: h.technicianId, type: 'check', day: h.day, issueId: h.id, issueIds: [h.id], title: h.title,
      unitNumber: h.unitNumber, propertyName: h.propertyName, kindName: checkKind?.name ?? null, pay, status,
      splitWith: null, helped: false, outsourced: 0, problems: 1,
    });
  }
  return [...lines, ...checks.values()].sort(byDay);
}

/** A technician's month: lines counted by what they are, and the pay that is known. */
export interface PayTotal { technicianId: string; jobs: number; checks: number; pay: number; noPrice: number; noKind: number }

export function payTotals(lines: readonly PayLine[]): PayTotal[] {
  const by = new Map<string, PayTotal>();
  for (const l of lines) {
    const t = by.get(l.technicianId) ?? { technicianId: l.technicianId, jobs: 0, checks: 0, pay: 0, noPrice: 0, noKind: 0 };
    if (l.type === 'job') t.jobs++; else t.checks++;
    if (l.pay != null) t.pay += l.pay;
    if (l.status === 'no_price') t.noPrice++;
    if (l.status === 'no_kind') t.noKind++;
    by.set(l.technicianId, t);
  }
  return [...by.values()];
}
