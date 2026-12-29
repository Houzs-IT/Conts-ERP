/* Two buyers with one PO open: the editor sends its whole header, so the second Save put back the supplier, dates and
   notes the first had just saved, and nobody was told. The editor now sends the `updated_at` it loaded and an older one is
   refused. A caller that sends none (the AI connector changes one date) is not an editor holding an old screen, and passes. */

export const PO_VERSION_CONFLICT = {
  error: 'po_version_conflict',
  message: 'Someone else changed this purchase order while you were editing. Your changes are still on this screen; copy what you need, then refresh.',
} as const;

const ms = (v: unknown): number => (typeof v === 'string' || v instanceof Date ? new Date(v).getTime() : Number.NaN);

/** True when `expected` (what the editor loaded) is no longer the row's own `updated_at`. */
export function poVersionStale(expected: unknown, current: unknown): boolean {
  if (expected === undefined || expected === null || expected === '') return false;
  return ms(expected) !== ms(current);
}
