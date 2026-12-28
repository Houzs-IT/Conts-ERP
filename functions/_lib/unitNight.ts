import { numericDay } from './format';

/** Whether a unit with nobody staying a night can take a guest that night, as Operations > Today shows it
 *  (functions/api/operations/day.ts): Ready, Needs cleaning, Cleaning now or Blocked for repair.
 *  Ready only when no cleaning job on the unit is still open (owner, 26 Dec 2026): an overdue job nobody took means
 *  nobody cleaned the unit, whatever the unit's own status says. The Cleaning board carries the same open jobs over
 *  onto today, so the two screens tell one story. */
export type NightStatus = 'ready' | 'needs_cleaning' | 'cleaning' | 'blocked';

/** The unit's oldest cleaning job not done, dated on or before the night, and whether any open one is under way. */
export interface OpenClean { day: string; assigned: boolean; started: boolean }

export interface NightFacts {
  /** A repair block that night, or the unit marked under repair or blocked; `blockNote` says why. */
  blocked: boolean; blockNote: string | null;
  readiness: string;
  /** The night asked about is tonight; `today` is the Malaysian date now. */
  tonight: boolean; today: string;
  /** A guest leaves that day: whether they are out yet, and when they leave. */
  leaving: boolean; guestOut: boolean; leavesAt: string | null;
  openClean: OpenClean | null;
  /** The clean dated that day is done. */
  cleanedThatDay: boolean;
}

/** In the Cleaning board's words: Unassigned or To do, and the day it is overdue since. */
export const openCleanNote = (c: OpenClean, today: string): string =>
  `Cleaning job ${c.assigned ? 'to do' : 'unassigned'}${c.day < today ? `, overdue since ${numericDay(c.day)}` : ''}`;

export function nightStatus(f: NightFacts): { status: NightStatus; note: string | null } {
  if (f.blocked) return { status: 'blocked', note: f.blockNote };
  const guest = f.guestOut ? 'Guest out' : `Guest leaves ${f.leavesAt || '11:00'}`;
  if (f.openClean?.started) return { status: 'cleaning', note: null };
  if (f.openClean) return { status: 'needs_cleaning', note: f.leaving ? guest : openCleanNote(f.openClean, f.today) };
  if (f.cleanedThatDay) return { status: 'ready', note: null };
  // No cleaning job at all: the unit's own status, set by hand or by a guest leaving.
  if (f.tonight && f.readiness === 'cleaning') return { status: 'cleaning', note: null };
  if (f.leaving) return { status: 'needs_cleaning', note: guest };
  if (['dirty', 'inspection', 'occupied', 'cleaning'].includes(f.readiness)) return { status: 'needs_cleaning', note: null };
  return { status: 'ready', note: null };
}
