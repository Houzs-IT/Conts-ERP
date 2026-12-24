export type SoHeaderPayload = Record<string, unknown>;

const norm = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

const comparable = (v: unknown): boolean =>
  v === null ||
  v === undefined ||
  typeof v === 'string' ||
  typeof v === 'number' ||
  typeof v === 'boolean';

const TRAVEL_TOGETHER: readonly (readonly string[])[] = [
  ['fairVenue', 'fairOrganizer', 'fairStart', 'fairEnd', 'fairDate'],
];

export function diffHeaderPayload(
  original: SoHeaderPayload,
  next: SoHeaderPayload,
): SoHeaderPayload {
  const out: SoHeaderPayload = {};
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if (!(key in original)) {
      out[key] = value;
      continue;
    }
    const prev = original[key];
    if (comparable(prev) && comparable(value) && norm(prev) === norm(value)) continue;
    out[key] = value;
  }
  for (const group of TRAVEL_TOGETHER) {
    if (!group.some((k) => k in out)) continue;
    for (const k of group) if (next[k] !== undefined) out[k] = next[k];
  }
  return out;
}

export const hasHeaderChanges = (patch: SoHeaderPayload): boolean =>
  Object.keys(patch).length > 0;
