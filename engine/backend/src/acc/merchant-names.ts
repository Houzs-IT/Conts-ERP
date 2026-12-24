const nameKey = (s: string | null | undefined): string => String(s ?? '').trim().toUpperCase();

export function merchantNamesOf(a: { display_name: string; so_names?: readonly string[] | null }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of [a.display_name, ...(a.so_names ?? [])]) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the names come off a database row and may be null
    const t = String(n ?? '').trim();
    if (t === '' || seen.has(nameKey(t))) continue;
    seen.add(nameKey(t));
    out.push(t);
  }
  return out;
}

export function keyedAs(provider: string | null | undefined, names: readonly string[]): boolean {
  const k = nameKey(provider);
  return k !== '' && names.some((n) => nameKey(n) === k);
}

export function merchantKeyedAs<T extends { display_name: string; so_names?: readonly string[] | null }>(
  provider: string | null | undefined, merchants: readonly T[],
): T | null {
  return merchants.find((m) => keyedAs(provider, merchantNamesOf(m))) ?? null;
}
