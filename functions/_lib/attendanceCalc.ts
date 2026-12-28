export interface Point { lat: number; lng: number }
export interface Site extends Point { id: string; name: string; radiusM: number }
export interface Nearest { id: string; name: string; metres: number; radiusM: number; onSite: boolean }

export const ON_SITE_METRES = 200;

export const FORGOTTEN_AFTER_HOURS = 16;

const toRad = (d: number): number => (d * Math.PI) / 180;

export function distanceM(a: Point, b: Point): number {
  const R = 6_371_000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

export function placeOf(p: Point | null, sites: Site[]): Nearest | null {
  if (!p) return null;
  let inside: Nearest | null = null;
  let closest: Nearest | null = null;
  for (const s of sites) {
    const metres = distanceM(p, s);
    const n: Nearest = { id: s.id, name: s.name, metres, radiusM: s.radiusM, onSite: metres <= s.radiusM };
    if (n.onSite && (!inside || metres < inside.metres)) inside = n;
    if (!closest || metres < closest.metres) closest = n;
  }
  return inside ?? closest;
}

export function openTooLong(clockInAt: string, now = Date.now()): boolean {
  return now - Date.parse(clockInAt) > FORGOTTEN_AFTER_HOURS * 3_600_000;
}

export function isForgottenOut(r: { clock_in_at: string; clock_out_at: string | null; forgot_out: number }, now = Date.now()): boolean {
  return !!r.forgot_out || (!r.clock_out_at && openTooLong(r.clock_in_at, now));
}

export function coord(v: unknown, limit: 90 | 180): number | null {
  const n = typeof v === 'string' && v.trim() ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

export function workedMinutes(inAt: string, outAt: string | null, now = Date.now()): number {
  const end = outAt ? Date.parse(outAt) : now;
  return Math.max(0, Math.floor((end - Date.parse(inAt)) / 60_000));
}

export function mytInstant(day: string, hhmm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  return new Date(`${day}T${hhmm}:00+08:00`).toISOString();
}
