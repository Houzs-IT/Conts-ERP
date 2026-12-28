import { fmtDayMonthRange } from '../shared/format';

export type FairProjectRow = {
  projectId: number;
  venue: string | null;
  organizer: string | null;
  brand: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string | null;
  eventType?: string | null;
};

export type FairOption = {
  key: string;
  venue: string;
  organizer: string;
  solo: boolean;
  startDate: string;
  endDate: string | null;
  projectIds: number[];
};

export type FairOptionGroups = {
  running: FairOption[];
  earlier: FairOption[];
};

const clean = (v: string | null | undefined): string =>
  typeof v === 'string' ? v.trim() : '';

export function fairKeyPart(v: string | null | undefined): string {
  return clean(v).toLowerCase().replace(/\s+/g, ' ');
}

export const FAIR_LOOKBACK_DAYS = 28;

export function lookbackWindow(
  date: string,
  days: number = FAIR_LOOKBACK_DAYS,
): { start: string; end: string } {
  const end = clean(date).slice(0, 10);
  const y = Number(end.slice(0, 4));
  const m = Number(end.slice(5, 7));
  const d = Number(end.slice(8, 10));
  const start = new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
  return { start, end };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function fairPickedPeriod(body: {
  fairStart?: unknown;
  fairEnd?: unknown;
}): { startDate: string; endDate: string | null } | null {
  const start = typeof body.fairStart === 'string' ? body.fairStart.slice(0, 10) : '';
  if (!ISO_DATE.test(start)) return null;
  const end = typeof body.fairEnd === 'string' ? body.fairEnd.slice(0, 10) : '';
  return { startDate: start, endDate: ISO_DATE.test(end) ? end : null };
}

export function editFairPick(
  body: { fairVenue?: unknown; venue?: unknown; fairOrganizer?: unknown; fairStart?: unknown; fairEnd?: unknown },
  storedVenue: string | null,
): { venue: string; organizer: string; picked: { startDate: string; endDate: string | null } } | null {
  const organizer = typeof body.fairOrganizer === 'string' ? body.fairOrganizer.trim() : '';
  const picked = fairPickedPeriod(body);
  const venue = [body.fairVenue, body.venue, storedVenue]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .find((v) => v !== '');
  if (!organizer || !picked || !venue) return null;
  return { venue, organizer, picked };
}

export function fairDayOnSave(
  body: { fairOrganizer?: unknown; fairStart?: unknown; fairEnd?: unknown; fairDate?: unknown },
  soDate: string | null,
): string | null {
  const organizer = typeof body.fairOrganizer === 'string' ? body.fairOrganizer.trim() : '';
  const picked = fairPickedPeriod(body);
  const day = typeof body.fairDate === 'string' ? body.fairDate.slice(0, 10) : '';
  if (!organizer || !picked || !ISO_DATE.test(day)) return null;
  if (day < picked.startDate || day > (picked.endDate ?? picked.startDate)) return null;
  const cap = clean(soDate).slice(0, 10);
  if (ISO_DATE.test(cap) && day > cap) return null;
  return day;
}

export function fairDayMissing(
  body: { fairOrganizer?: unknown; fairStart?: unknown; fairEnd?: unknown; fairDate?: unknown },
  soDate: string | null,
): boolean {
  const organizer = typeof body.fairOrganizer === 'string' ? body.fairOrganizer.trim() : '';
  if (!organizer || !fairPickedPeriod(body)) return false;
  return fairDayOnSave(body, soDate) === null;
}

export function periodContains(
  row: Pick<FairProjectRow, 'startDate' | 'endDate'>,
  date: string,
): boolean {
  if (!row.startDate) return false;
  if (row.startDate > date) return false;
  if ((row.endDate ?? row.startDate) < date) return false;
  return true;
}

export function isPickableFair(row: FairProjectRow): boolean {
  if (clean(row.status).toLowerCase() === 'cancelled') return false;
  if (!clean(row.venue)) return false;
  if (!clean(row.organizer)) return false;
  if (!row.startDate) return false;
  return true;
}

function isSoloRow(row: FairProjectRow): boolean {
  return clean(row.eventType).toLowerCase() === 'solo';
}

function labelOrganizer(o: Pick<FairOption, 'organizer' | 'solo'>): string {
  return o.solo ? 'SOLO' : o.organizer;
}

function optionKey(venue: string, organizer: string, start: string, end: string | null): string {
  return [fairKeyPart(venue), fairKeyPart(organizer), start, end ?? ''].join('|');
}

/**
 * Build the two dropdown groups for one order date.
 *
 * @param rows    Every pickable project for the CALLER'S COMPANY that overlaps
 *                the lookback window. Scoping is the loader's job; this function
 *                never sees a company id and must not invent one.
 * @param soDate  The ORDER's date (`YYYY-MM-DD`, MYT). The window is measured
 *                back from THIS date, and it is also the line between the two
 *                groups: a fair still running on it, or one already closed.
 */
export function buildFairOptions(rows: FairProjectRow[], soDate: string): FairOptionGroups {
  const date = clean(soDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { running: [], earlier: [] };
  const { start: windowStart } = lookbackWindow(date);

  const byKey = new Map<string, FairOption>();
  for (const row of rows) {
    if (!isPickableFair(row)) continue;
    const venue = clean(row.venue);
    const organizer = clean(row.organizer);
    const start = row.startDate as string;
    const end = row.endDate ? clean(row.endDate) : null;

    if (start > date) continue;
    if ((end ?? start) < windowStart) continue;

    const key = optionKey(venue, organizer, start, end);
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.projectIds.includes(row.projectId)) existing.projectIds.push(row.projectId);
      continue;
    }
    byKey.set(key, {
      key, venue, organizer, solo: isSoloRow(row), startDate: start, endDate: end,
      projectIds: [row.projectId],
    });
  }

  const all = [...byKey.values()];
  for (const o of all) o.projectIds.sort((a, b) => a - b);

  const running: FairOption[] = [];
  const earlier: FairOption[] = [];
  for (const o of all) {
    if (periodContains({ startDate: o.startDate, endDate: o.endDate }, date)) running.push(o);
    else earlier.push(o);
  }

  running.sort((a, b) => a.venue.localeCompare(b.venue) || a.organizer.localeCompare(b.organizer));
  earlier.sort(
    (a, b) =>
      b.startDate.localeCompare(a.startDate) ||
      a.venue.localeCompare(b.venue) ||
      a.organizer.localeCompare(b.organizer),
  );

  return { running, earlier };
}

export type FairMatch =
  | 'PICKED'
  | 'PENDING'
  | 'AMBIGUOUS'
  | 'UNMATCHED';

export type FairResolution = {
  projectId: number | null;
  match: FairMatch;
  candidateIds: number[];
};

export function resolveFair(input: {
  candidates: FairProjectRow[];
  brand: string | null;
  organizer: string | null;
}): FairResolution {
  const wantOrg = fairKeyPart(input.organizer);
  const wantBrand = fairKeyPart(input.brand);

  const narrowed = input.candidates
    .filter(isPickableFair)
    .filter((r) => (wantOrg ? fairKeyPart(r.organizer) === wantOrg : true));

  const candidateIds = [...new Set(narrowed.map((r) => r.projectId))].sort((a, b) => a - b);
  if (narrowed.length === 0) return { projectId: null, match: 'PENDING', candidateIds };

  if (wantBrand) {
    const onBrand = narrowed.filter((r) => fairKeyPart(r.brand) === wantBrand);
    if (onBrand.length === 0) return { projectId: null, match: 'UNMATCHED', candidateIds };
    return oneBoothOrNothing(onBrand, candidateIds);
  }

  return oneBoothOrNothing(narrowed, candidateIds);
}

/** A BOOTH is one organizer's stand for one brand. Two project rows that agree
 *  on both are duplicate records of the same booth — the data-gaps report's
 *  first clean run (2026-09-13) found 66 such groups across all years, 9 of them
 *  inside Jun-Dec 2026 — and collapsing them to the lowest id is a documented,
 *  stable arbiter (the same choice `venue-binding.ts` makes between
 *  indistinguishable projects): an auditable tie-break beats a planner-order
 *  coin flip, and beats refusing to link an order that has exactly one real
 *  answer. `report-fair-data-gaps.mjs` lists the duplicates so they get merged.
 *
 *  Two rows that differ on organizer or brand are DIFFERENT FAIRS with different
 *  P&L, and the lowest id there would be a guess wearing a rule's clothes —
 *  MID VALLEY on 2026-03-20 had MLE and REX side by side. That case answers
 *  AMBIGUOUS and a person decides. */
function oneBoothOrNothing(rows: FairProjectRow[], candidateIds: number[]): FairResolution {
  /* THE PERIOD IS PART OF THE BOOTH KEY (added 2026-09-19). Without it, REX /
     AKEMI at one venue twice inside the lookback window read as ONE booth and
     collapsed to the lower id — silently posting the second fair's sales to the
     first fair's P&L. That could not happen while the caller filtered to fairs
     running on the order date, because only one of them ever was; the window
     made two of them reachable at once, so the key has to carry what now tells
     them apart. Two rows that differ only by period are DIFFERENT FAIRS. */
  const booths = new Set(
    rows.map((r) => `${fairKeyPart(r.organizer)}|${fairKeyPart(r.brand)}|${r.startDate ?? ''}|${r.endDate ?? ''}`),
  );
  if (booths.size > 1) return { projectId: null, match: 'AMBIGUOUS', candidateIds };
  const pick = rows.reduce((lo, r) => (r.projectId < lo.projectId ? r : lo));
  return { projectId: pick.projectId, match: 'PICKED', candidateIds };
}

export function fairOptionLabel(o: Pick<FairOption, 'venue' | 'organizer' | 'solo' | 'startDate' | 'endDate'>): string {
  return `${o.venue} — ${labelOrganizer(o)} (${fmtDayMonthRange(o.startDate, o.endDate)})`;
}

export type LinkedFair = Pick<FairOption, 'venue' | 'organizer' | 'solo' | 'startDate' | 'endDate'>;

export function linkedFairOf(row: FairProjectRow): LinkedFair | null {
  const venue = clean(row.venue);
  const organizer = clean(row.organizer);
  const start = clean(row.startDate).slice(0, 10);
  if (!venue || !organizer || !ISO_DATE.test(start)) return null;
  const end = clean(row.endDate).slice(0, 10);
  return { venue, organizer, solo: isSoloRow(row), startDate: start, endDate: ISO_DATE.test(end) ? end : null };
}
