/* ONE ORDER, MORE THAN ONE STOP (review of #1768, 15 Dec 2026). A re-schedule never deletes a stop on a COMPLETED
   trip (nothing is deleted through the AI connector): the stop stays as the record of that run and the redelivery adds
   a new one. So a DO, or an ASSR leg, can have two stops. Everything that shows or acts on "the" stop takes the one
   pickStop picks, never whichever row the database happened to return last:
     1. a trip still on (PLANNED / IN_PROGRESS) before a COMPLETED one, before a CANCELLED or unknown one;
     2. then the stop written last (created_at);
     3. then the later row. Pure, so it is tested without a database. */

export const tripStatusRank = (status: unknown): number => {
  const s = String(status ?? '').toUpperCase();
  if (s === 'PLANNED' || s === 'IN_PROGRESS') return 0;
  if (s === 'COMPLETED') return 1;
  return 2;
};

export function pickStop<T>(
  stops: readonly T[],
  statusOf: (s: T) => unknown,
  createdAtOf: (s: T) => string | null | undefined,
): T | undefined {
  let best: T | undefined;
  let bestRank = Infinity;
  let bestAt = '';
  for (const s of stops) {
    const rank = tripStatusRank(statusOf(s));
    const at = String(createdAtOf(s) ?? '');
    if (rank < bestRank || (rank === bestRank && at >= bestAt)) { best = s; bestRank = rank; bestAt = at; }
  }
  return best;
}

/** pickStop for each key (a DO id, "caseId#stopType"): one stop per key. */
export function pickStopPerKey<T>(
  stops: readonly T[],
  keyOf: (s: T) => string | null,
  statusOf: (s: T) => unknown,
  createdAtOf: (s: T) => string | null | undefined,
): Map<string, T> {
  const groups = new Map<string, T[]>();
  for (const s of stops) {
    const k = keyOf(s);
    if (k == null) continue;
    const g = groups.get(k);
    if (g) g.push(s); else groups.set(k, [s]);
  }
  const out = new Map<string, T>();
  for (const [k, g] of groups) { const p = pickStop(g, statusOf, createdAtOf); if (p !== undefined) out.set(k, p); }
  return out;
}
