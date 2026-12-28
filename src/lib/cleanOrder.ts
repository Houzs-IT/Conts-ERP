export interface CleanOrderInput {
  checkIn: string | null; checkInDay?: string | null; day?: string | null;
  guestIn?: boolean; checkOut?: string | null;
  done?: boolean; building?: string | null; unit?: string | null;
}

export const VERY_LATE_CHECK_IN = '20:00';

const HHMM = /^\d{2}:\d{2}$/;

export function checkInBucket(checkIn: string | null | undefined, checkInDay?: string | null, day?: string | null): 0 | 1 | 2 {
  if (!checkIn || !HHMM.test(checkIn)) return 1;
  if (checkInDay && day && checkInDay > day) return 2;
  return checkIn > VERY_LATE_CHECK_IN ? 2 : 0;
}

const arrival = (x: CleanOrderInput) => `${x.checkInDay ?? x.day ?? ''}T${x.checkIn}`;
const departure = (x: CleanOrderInput) => `${x.day ?? ''}T${x.checkOut && HHMM.test(x.checkOut) ? x.checkOut : '99:99'}`;

export function compareForCleaner(a: CleanOrderInput, b: CleanOrderInput): number {
  const done = Number(!!a.done) - Number(!!b.done);
  if (done) return done;
  const waiting = Number(!!a.guestIn) - Number(!!b.guestIn);
  if (waiting) return waiting;
  if (a.guestIn && b.guestIn) {
    const at = departure(a), bt = departure(b);
    if (at !== bt) return at < bt ? -1 : 1;
  }
  const ba = checkInBucket(a.checkIn, a.checkInDay, a.day), bb = checkInBucket(b.checkIn, b.checkInDay, b.day);
  if (ba !== bb) return ba - bb;
  if (ba !== 1) {
    const at = arrival(a), bt = arrival(b);
    if (at !== bt) return at < bt ? -1 : 1;
  }
  const building = (a.building ?? '').localeCompare(b.building ?? '');
  if (building) return building;
  return (a.unit ?? '').localeCompare(b.unit ?? '', undefined, { numeric: true });
}

export function sortForCleaner<T>(rows: readonly T[], key: (row: T) => CleanOrderInput): T[] {
  return rows.map(r => ({ r, k: key(r) })).sort((x, y) => compareForCleaner(x.k, y.k)).map(x => x.r);
}

export function sortBuildings<G>(groups: readonly G[], name: (g: G) => string, last?: (g: G) => boolean): G[] {
  return [...groups].sort((a, b) => Number(last?.(a) ?? false) - Number(last?.(b) ?? false)
    || name(a).localeCompare(name(b), undefined, { numeric: true, sensitivity: 'base' }));
}
