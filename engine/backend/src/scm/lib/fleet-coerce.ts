const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const blank = (v: unknown): boolean => v === null || v === undefined || v === '';

export function iso(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) ? s : null;
}

export function normPlate(p: string | null | undefined): string {
  return (p ?? '').replace(/\s+/g, '').toUpperCase();
}

export function dateOrNull(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) ? { ok: true, value: s } : { ok: false };
}

export function intOrNull(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

export function numOrNull(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

export function floatOrNull(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n)) return { ok: false };
  return { ok: true, value: n };
}

export function tsOrNull(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  const s = String(v);
  const t = Date.parse(s);
  if (Number.isNaN(t)) return { ok: false };
  return { ok: true, value: s };
}

export function refsOrNull(v: unknown): { ok: true; value: string[] | null } | { ok: false } {
  if (blank(v)) return { ok: true, value: null };
  if (!Array.isArray(v)) return { ok: false };
  const out = v.map((x) => String(x).trim()).filter(Boolean);
  return { ok: true, value: out.length ? out : null };
}
