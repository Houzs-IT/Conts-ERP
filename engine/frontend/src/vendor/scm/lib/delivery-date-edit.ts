export function deliveryDateChange(
  current: string,
  next: string,
): { changed: boolean; value: string | null } {
  const cur = (current || '').trim();
  const val = (next || '').trim();
  if (val === cur) return { changed: false, value: null };
  return { changed: true, value: val === '' ? null : val };
}
