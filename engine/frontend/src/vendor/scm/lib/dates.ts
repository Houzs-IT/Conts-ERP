// ----------------------------------------------------------------------------
// dates — Malaysia-calendar date helpers for form defaults.
//
// `new Date().toISOString().slice(0, 10)` is the UTC calendar date; Malaysia
// is UTC+8, so before 08:00 MYT it returns YESTERDAY — every "today" form
// default (doc dates, payment dates, filter ranges) was a day off each
// morning. Mirror of `todayMY()` (SoFromProducts.tsx): shift the clock +8h,
// then read the UTC date — that IS the Malaysian calendar date, regardless of
// the browser's own timezone.
// ----------------------------------------------------------------------------

export const todayMyt = (offsetDays = 0): string =>
  new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000)
    .toISOString().slice(0, 10);

/** The Malaysian (UTC+8) calendar day a given instant falls on, as `YYYY-MM-DD`.
 *  Frontend mirror of the backend `mytDateOf()` (scm/lib/my-time.ts).
 *
 *  Returns null when the instant is missing or unparseable. Deliberately NOT
 *  `?? todayMyt()` or `?? ''`: a date we could not read is an error for the
 *  caller to surface, and defaulting it would either silently unlock a control
 *  or silently deny one — both of which lie to the operator about why. */
export const mytDayOf = (instant: string | null | undefined): string | null => {
  if (!instant) return null;
  const t = new Date(instant).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);
};

export const isCreatedTodayMyt = (createdAt: string | null | undefined): boolean => {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return false;
  return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10) === todayMyt();
};
