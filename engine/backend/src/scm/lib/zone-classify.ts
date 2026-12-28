export const ZONES = [
  'KL', 'PJ', 'KLANG', 'KAJANG', 'RAWANG', 'PUCHONG',
  'NS', 'MELAKA', 'JOHOR',
  'PENANG', 'KEDAH', 'PERAK',
  'PAHANG', 'EAST',
] as const;

export type Zone = (typeof ZONES)[number];

export const ZONE_SET: ReadonlySet<string> = new Set(ZONES);

export const KLANG_VALLEY_ZONES: readonly Zone[] = ['KL', 'PJ', 'KLANG', 'KAJANG', 'RAWANG', 'PUCHONG'];
const KV_SET: ReadonlySet<string> = new Set(KLANG_VALLEY_ZONES);

export function isKlangValleyZone(zone: string | null | undefined): boolean {
  return zone != null && KV_SET.has(zone);
}

export interface ZonePrefixRule {
  zone: string;
  prefixStart: number;
  prefixEnd: number;
}

export const DEFAULT_ZONE_PREFIX_MAP: readonly ZonePrefixRule[] = [
  { zone: 'KEDAH', prefixStart: 5, prefixEnd: 9 },
  { zone: 'PENANG', prefixStart: 10, prefixEnd: 14 },
  { zone: 'PERAK', prefixStart: 30, prefixEnd: 36 },
  { zone: 'EAST', prefixStart: 15, prefixEnd: 24 },
  { zone: 'PAHANG', prefixStart: 25, prefixEnd: 28 },
  { zone: 'PAHANG', prefixStart: 39, prefixEnd: 39 },
  { zone: 'PAHANG', prefixStart: 49, prefixEnd: 49 },
  { zone: 'PAHANG', prefixStart: 69, prefixEnd: 69 },
  { zone: 'PJ', prefixStart: 40, prefixEnd: 40 },
  { zone: 'KLANG', prefixStart: 41, prefixEnd: 42 },
  { zone: 'KAJANG', prefixStart: 43, prefixEnd: 43 },
  { zone: 'PJ', prefixStart: 46, prefixEnd: 47 },
  { zone: 'RAWANG', prefixStart: 48, prefixEnd: 48 },
  { zone: 'KL', prefixStart: 50, prefixEnd: 60 },
  { zone: 'KL', prefixStart: 68, prefixEnd: 68 },
  { zone: 'NS', prefixStart: 70, prefixEnd: 73 },
  { zone: 'MELAKA', prefixStart: 75, prefixEnd: 78 },
  { zone: 'JOHOR', prefixStart: 79, prefixEnd: 86 },
];

export function parsePostcode(raw: string | null | undefined): string | null {
  const s = String(raw ?? '');
  const m = /(?<!\d)(\d{5})(?!\d)/.exec(s);
  return m ? m[1] : null;
}

export function postcodePrefix(postcode: string | null | undefined): number | null {
  const pc = parsePostcode(postcode) ?? (postcode && /^\d{5}$/.test(String(postcode).trim()) ? String(postcode).trim() : null);
  if (!pc) return null;
  return Number(pc.slice(0, 2));
}

export function zoneForPostcode(
  postcode: string | null | undefined,
  map: readonly ZonePrefixRule[],
): string | null {
  const prefix = postcodePrefix(postcode);
  if (prefix == null || !Number.isFinite(prefix)) return null;
  let best: ZonePrefixRule | null = null;
  let bestWidth = Number.POSITIVE_INFINITY;
  for (const rule of map) {
    if (prefix < rule.prefixStart || prefix > rule.prefixEnd) continue;
    const width = rule.prefixEnd - rule.prefixStart;
    if (width < bestWidth) {
      best = rule;
      bestWidth = width;
    }
  }
  return best ? best.zone : null;
}

export interface ZonedAddress {
  postcode?: string | null;
  address1?: string | null;
  address2?: string | null;
}

export interface ZoneResult {
  zone: string | null;
  method: 'postcode' | 'none';
  postcode: string | null;
}

export function zoneForAddress(
  parts: ZonedAddress,
  map: readonly ZonePrefixRule[],
): ZoneResult {
  const pc =
    parsePostcode(parts.postcode) ??
    parsePostcode(parts.address2) ??
    parsePostcode(parts.address1);
  if (!pc) return { zone: null, method: 'none', postcode: null };
  return { zone: zoneForPostcode(pc, map), method: 'postcode', postcode: pc };
}
