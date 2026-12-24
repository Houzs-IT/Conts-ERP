import { normaliseTypographicQuotes } from './mfg-pricing';

const foldForPool = (s: string): string => normaliseTypographicQuotes(s).trim();

export function inFabricPool(pool: readonly string[], value: string): boolean {
  if (pool.includes(value)) return true;
  const wanted = foldForPool(value);
  return pool.some((p) => foldForPool(p) === wanted);
}

export function fabricAllowedByPool(
  pool: readonly string[] | null | undefined,
  colourId: string | null,
  fabricId: string | null,
): boolean {
  if (!Array.isArray(pool) || pool.length === 0) return true;
  if (colourId && inFabricPool(pool, colourId)) return true;
  return fabricId !== null && fabricId !== '' && inFabricPool(pool, fabricId);
}
