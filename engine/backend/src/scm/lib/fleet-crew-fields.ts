export const NAME_MAX = 120;

export const IC_MAX = 20;

export const INVALID_IC = Symbol('invalid_ic');

const onlyDigits = (s: string): string => s.replace(/\D+/g, '');

export function normalizeIc(raw: unknown): string | null | typeof INVALID_IC {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.length > IC_MAX) return INVALID_IC;

  const digits = onlyDigits(s);
  if (digits.length === 12 && onlyDigits(s) === s.replace(/[-\s]/g, '')) {
    return `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
  }
  return s.toUpperCase();
}
