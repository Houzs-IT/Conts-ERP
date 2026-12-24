export const upperFill = (s: string | null | undefined): string | null => {
  const t = String(s ?? '').trim();
  return t === '' ? null : t.toUpperCase();
};
