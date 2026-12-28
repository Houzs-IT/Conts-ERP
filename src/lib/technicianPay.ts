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

export interface PayKind { id: string; name: string; prices: readonly TaskPrice[] }

export interface FinishedJob {
  id: string; day: string; title: string;
  technicianId: string | null; helperId: string | null; kindId: string | null;
  unitId: string | null; unitNumber: string | null; propertyName: string | null;
  outsourced: number;
}

export interface HandOver {
  id: string; day: string; title: string; technicianId: string | null;
  unitId: string | null; buildingId: string | null; unitNumber: string | null; propertyName: string | null;
}

export type PayStatus = 'paid' | 'no_price' | 'no_kind';

export interface PayLine {
  key: string; technicianId: string; type: 'job' | 'check'; day: string;
  issueId: string; issueIds: string[];
  title: string; unitNumber: string | null; propertyName: string | null;
  kindName: string | null;
  pay: number | null; status: PayStatus;
  splitWith: string | null; helped: boolean;
  outsourced: number; problems: number;
}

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
