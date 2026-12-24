import type { FairPickValue } from './FairPicker';
import type { LinkedFair } from '../vendor/scm/lib/fair-options-queries';

export type { LinkedFair };

export type FairEvent = Pick<LinkedFair, 'venue' | 'organizer' | 'startDate' | 'endDate'> & { day: string | null };

const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const sameText = (a: string, b: string) => normText(a) === normText(b);

export function fairEventOf(v: FairPickValue): FairEvent | null {
  return v.venue && v.organizer && v.startDate
    ? { venue: v.venue, organizer: v.organizer, startDate: v.startDate, endDate: v.endDate, day: v.day }
    : null;
}

export function linkedEvent(
  orderVenue: string | null,
  linked: LinkedFair | null | undefined,
  day: string | null,
): FairEvent | null {
  if (!orderVenue || !linked || !sameText(orderVenue, linked.venue)) return null;
  return { venue: orderVenue, organizer: linked.organizer, startDate: linked.startDate, endDate: linked.endDate, day };
}

export function fairPickValue(venue: string | null, event: FairEvent | null): FairPickValue {
  return {
    venue,
    organizer: event?.organizer ?? null,
    startDate: event?.startDate ?? null,
    endDate: event?.endDate ?? null,
    day: event?.day ?? null,
  };
}

export function fairEditPatch(event: FairEvent | null): {
  fairVenue: string | null; fairOrganizer: string | null; fairStart: string | null; fairEnd: string | null; fairDate: string | null;
} {
  return {
    fairVenue: event?.venue ?? null,
    fairOrganizer: event?.organizer ?? null,
    fairStart: event?.startDate ?? null,
    fairEnd: event?.endDate ?? null,
    fairDate: event?.day ?? null,
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FAIR_DAYS = 400;

export function fairDaysOf(
  event: Pick<FairPickValue, 'startDate' | 'endDate'>,
  cap: string | null,
): string[] {
  const start = (event.startDate ?? '').slice(0, 10);
  if (!ISO_DATE.test(start)) return [];
  const endRaw = (event.endDate ?? '').slice(0, 10);
  const capDay = (cap ?? '').slice(0, 10);
  let last = ISO_DATE.test(endRaw) && endRaw > start ? endRaw : start;
  if (ISO_DATE.test(capDay) && capDay < last) last = capDay;
  const [y, m, d] = [Number(start.slice(0, 4)), Number(start.slice(5, 7)), Number(start.slice(8, 10))];
  const out: string[] = [];
  for (let i = 0; i < MAX_FAIR_DAYS; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (day > last) break;
    out.push(day);
  }
  return out;
}

export function soleFairDay(event: Pick<FairPickValue, 'startDate' | 'endDate'>, cap: string | null): string | null {
  const days = fairDaysOf(event, cap);
  return days.length === 1 ? days[0]! : null;
}

type FairKeys = Partial<Record<keyof ReturnType<typeof fairEditPatch>, unknown>>;

export function fairDayCheck(now: FairKeys, was: FairKeys): Record<string, string | null> {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const key = (k: FairKeys) =>
    [normText(text(k.fairVenue)), normText(text(k.fairOrganizer)), text(k.fairStart), text(k.fairEnd), text(k.fairDate)].join('|');
  if (key(now) === key(was)) return {};
  return {
    fairOrganizer: text(now.fairOrganizer) || null,
    fairStart: text(now.fairStart) || null,
    fairEnd: text(now.fairEnd) || null,
    fairDate: text(now.fairDate) || null,
  };
}
