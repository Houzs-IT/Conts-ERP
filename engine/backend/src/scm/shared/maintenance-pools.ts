export type MaintPoolEntry = string | { value: string; active?: boolean };

export const maintEntryValue = (e: MaintPoolEntry): string =>
  typeof e === 'string' ? e : e.value;

export const maintEntryActive = (e: MaintPoolEntry): boolean =>
  typeof e === 'string' ? true : e.active !== false;

export const maintValues = (
  list: readonly MaintPoolEntry[] | null | undefined,
): string[] => (list ?? []).map(maintEntryValue);

export const maintActiveValues = (
  list: readonly MaintPoolEntry[] | null | undefined,
): string[] => (list ?? []).filter(maintEntryActive).map(maintEntryValue);

export const activeOptions = <T extends { value: string; active?: boolean }>(
  list: readonly T[] | null | undefined,
  keepValue?: string | null,
): T[] =>
  (list ?? []).filter(
    (o) => o.active !== false || (keepValue != null && keepValue !== '' && o.value === keepValue),
  );

export const maintPickerValues = (
  list: readonly MaintPoolEntry[] | null | undefined,
  current?: string | null,
): string[] => {
  const vals = maintActiveValues(list);
  if (current && !vals.includes(current) && maintValues(list).includes(current)) {
    vals.push(current);
  }
  return vals;
};

export const maintEntryWithValue = (e: MaintPoolEntry, value: string): MaintPoolEntry =>
  typeof e === 'string' ? value : { ...e, value };

export const maintEntryWithActive = (e: MaintPoolEntry, active: boolean): MaintPoolEntry => {
  const value = maintEntryValue(e);
  return active ? value : { value, active: false };
};

export function fillEmptyAllowedOptions<T extends Record<string, unknown>>(
  saved: T,
  fills: Record<string, readonly string[]>,
): T {
  const next: Record<string, unknown> = { ...saved };
  for (const [key, pool] of Object.entries(fills)) {
    const cur = next[key];
    if (pool.length > 0 && (!Array.isArray(cur) || cur.length === 0)) {
      next[key] = [...pool];
    }
  }
  return next as T;
}

/* ── Inch-mark hygiene on config SAVE (the quote-doubling mint, 2026-08-01) ──
 *
 * The costing audit's residual family carried variant keys with a DOUBLED inch
 * mark (`legheight=1""` vs the documents' `1"`). Tracing the mint: NO code
 * path in this repo (or the 2990 POS) appends a quote — every height editor is
 * a select fed by these option pools — so the doubling was a HAND-KEYED pool
 * value, copied verbatim into line variants and from there into ledger keys,
 * splitting one physical bucket in two. This save-side hygiene closes the
 * only in-repo door the class can walk through: option values in the
 * inch-bearing pools collapse any run of double-quote marks to one and drop
 * trailing whitespace, exactly the normalizeVariantKeyQuotes equivalence the
 * doc-relabel repair uses. Applied on WRITE only — stored history is never
 * rewritten, and computeVariantKey stays untouched (re-keying history is the
 * one thing this fix must never do). */

const INCH_POOLS = [
  'gaps',
  'legHeights',
  'sofaLegHeights',
  'divanHeights',
  'totalHeights',
  'sofaSizes',
] as const;

export const normalizeInchValue = (v: string): string =>
  v.replace(/"{2,}/g, '"').replace(/\s+$/, '');

export function normalizeConfigInchPools<T>(config: T): T {
  if (config == null || typeof config !== 'object' || Array.isArray(config)) return config;
  const obj = config as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = { ...obj };
  for (const pool of INCH_POOLS) {
    const list = obj[pool];
    if (!Array.isArray(list)) continue;
    let listChanged = false;
    const mapped = list.map((e) => {
      if (typeof e === 'string') {
        const n = normalizeInchValue(e);
        if (n !== e) listChanged = true;
        return n;
      }
      if (e && typeof e === 'object' && typeof (e as { value?: unknown }).value === 'string') {
        const val = (e as { value: string }).value;
        const n = normalizeInchValue(val);
        if (n !== val) {
          listChanged = true;
          return { ...(e as Record<string, unknown>), value: n };
        }
      }
      return e;
    });
    if (listChanged) {
      next[pool] = mapped;
      changed = true;
    }
  }
  return changed ? (next as T) : config;
}
