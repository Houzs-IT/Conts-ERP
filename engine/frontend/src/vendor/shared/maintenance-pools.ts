import { normaliseTypographicQuotes } from './mfg-pricing';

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

const foldPool = (pool: readonly string[]) => new Set(pool.map((v) => normaliseTypographicQuotes(String(v)).trim()));
const inFolded = (folded: Set<string>, value: string) =>
  folded.has(normaliseTypographicQuotes(String(value)).trim());

export const restrictPricedToPool = <T extends { value: string }>(
  opts: readonly T[],
  pool?: readonly string[] | null,
  keep?: string | null,
): T[] => {
  if (!Array.isArray(pool) || pool.length === 0) return [...opts];
  const folded = foldPool(pool);
  return opts.filter((o) => inFolded(folded, o.value) || (!!keep && o.value === keep));
};

export const restrictStringsToPool = (
  opts: readonly string[],
  pool?: readonly string[] | null,
  keep?: string | null,
): string[] => {
  if (!Array.isArray(pool) || pool.length === 0) return [...opts];
  const folded = foldPool(pool);
  return opts.filter((o) => inFolded(folded, o) || (!!keep && o === keep));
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
