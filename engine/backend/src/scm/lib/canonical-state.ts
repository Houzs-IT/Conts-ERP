const CANONICAL_STATES: ReadonlySet<string> = new Set([
  'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka',
  'Negeri Sembilan', 'Pahang', 'Perak', 'Perlis', 'Pulau Pinang',
  'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
]);

const ALIAS_MAP: ReadonlyMap<string, string> = new Map([
  ['JOHOR', 'Johor'],
  ['KEDAH', 'Kedah'],
  ['KELANTAN', 'Kelantan'],
  ['KL', 'Kuala Lumpur'],
  ['KUALA LUMPUR', 'Kuala Lumpur'],
  ['WP KUALA LUMPUR', 'Kuala Lumpur'],
  ['W P KUALA LUMPUR', 'Kuala Lumpur'],
  ['WILAYAH PERSEKUTUAN KUALA LUMPUR', 'Kuala Lumpur'],
  ['LABUAN', 'Labuan'],
  ['WP LABUAN', 'Labuan'],
  ['W P LABUAN', 'Labuan'],
  ['MELAKA', 'Melaka'],
  ['MALACCA', 'Melaka'],
  ['NEGERI SEMBILAN', 'Negeri Sembilan'],
  ['NS', 'Negeri Sembilan'],
  ['N S', 'Negeri Sembilan'],
  ['N SEMBILAN', 'Negeri Sembilan'],
  ['PAHANG', 'Pahang'],
  ['PENANG', 'Pulau Pinang'],
  ['PULAU PINANG', 'Pulau Pinang'],
  ['P PINANG', 'Pulau Pinang'],
  ['PERAK', 'Perak'],
  ['PERLIS', 'Perlis'],
  ['PUTRAJAYA', 'Putrajaya'],
  ['WP PUTRAJAYA', 'Putrajaya'],
  ['W P PUTRAJAYA', 'Putrajaya'],
  ['SABAH', 'Sabah'],
  ['SARAWAK', 'Sarawak'],
  ['SELANGOR', 'Selangor'],
  ['TERENGGANU', 'Terengganu'],
  ['TRENGGANU', 'Terengganu'],
]);

function probeKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
}

export function canonicalizeMyState(
  input: string | null | undefined,
  country?: string | null,
): string | null {
  if (input === null || input === undefined) return null;
  const trimmed = input.trim();
  if (trimmed === '') return input;
  if (country != null && country.trim() !== '') {
    const cu = country.trim().toUpperCase();
    if (cu !== 'MALAYSIA' && cu !== 'MY') return input;
  }
  if (CANONICAL_STATES.has(trimmed)) return trimmed;
  const key = probeKey(trimmed);
  return ALIAS_MAP.get(key) ?? input;
}

export function isCanonicalMyState(s: string | null | undefined): boolean {
  if (s === null || s === undefined) return false;
  return CANONICAL_STATES.has(s.trim());
}

export const CANONICAL_MY_STATES: readonly string[] = [
  'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka',
  'Negeri Sembilan', 'Pahang', 'Perak', 'Perlis', 'Pulau Pinang',
  'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
];
