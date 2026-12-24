export function effectiveStatusFilter(raw: string | undefined | null): string | undefined {
  if (raw == null) return undefined;
  const t = raw.trim();
  if (t === "" || t.toLowerCase() === "all") return undefined;
  return t;
}

export function isRangeNotSatisfiable(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === "PGRST103") return true;
  return typeof error.message === "string" && /range not satisfiable/i.test(error.message);
}
