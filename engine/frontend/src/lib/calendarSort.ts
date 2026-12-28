export const CALENDAR_STATE_ORDER: readonly string[] = [
  "PENANG",
  "KEDAH",
  "PERLIS",
  "PERAK",
  "IPOH",
  "KELANTAN",
  "TERENGGANU",
  "PAHANG",
  "SELANGOR",
  "KL",
  "KUALA LUMPUR",
  "PUTRAJAYA",
  "NEGERI SEMBILAN",
  "MELAKA",
  "JOHOR",
  "LABUAN",
  "SABAH",
  "SARAWAK",
];

const STATE_RANK = new Map(CALENDAR_STATE_ORDER.map((s, i) => [s, i] as const));

export function calendarStateRank(state: string | null | undefined): number {
  const key = (state ?? "").trim().toUpperCase();
  const r = STATE_RANK.get(key);
  return r === undefined ? CALENDAR_STATE_ORDER.length : r;
}

export interface CalendarSortable {
  state?: string | null;
  venue?: string | null;
  organizer?: string | null;
  brand?: string | null;
}

export function compareCalendarEvents(a: CalendarSortable, b: CalendarSortable): number {
  return (
    calendarStateRank(a.state) - calendarStateRank(b.state) ||
    (a.state ?? "").localeCompare(b.state ?? "") ||
    (a.venue ?? "").localeCompare(b.venue ?? "") ||
    (a.organizer ?? "").localeCompare(b.organizer ?? "") ||
    (a.brand ?? "").localeCompare(b.brand ?? "")
  );
}
