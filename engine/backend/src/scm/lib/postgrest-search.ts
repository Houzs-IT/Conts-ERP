export function escapeForOr(search: string): string {
  return String(search ?? '').replace(/[,(){}]/g, '_').trim();
}

export function phoneSearchOrParts(escaped: string, raw: string, normalize: (s: string) => string | null): string[] {
  const parts = [`phone.ilike.%${escaped}%`];
  const pn = normalize(raw);
  const digits = pn ? pn.replace(/^\+/, '') : null;
  if (digits && !escaped.includes(digits)) parts.push(`phone.ilike.%${escapeForOr(digits)}%`);
  return parts;
}
