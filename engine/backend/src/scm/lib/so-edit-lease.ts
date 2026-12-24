export const SO_EDIT_LEASE_MS = 60_000;

export const soEditLeaseExpiryIso = (now: number = Date.now()): string =>
  new Date(now + SO_EDIT_LEASE_MS).toISOString();

export type SoEditLeaseRefusal = 'held' | 'expired' | 'missing';

/**
 * MAY THIS CALLER TAKE A LOCK SOMEBODY ELSE'S TOKEN IS HOLDING?
 *
 * Only when the holder is the same person - mig 0348. The owner asked for this
 * in one sentence: 「锁记住是谁上的 —— 同一个人直接拿回自己的锁」. A lock left by
 * your own crashed save is not a colleague editing; making you wait it out
 * protects nobody.
 *
 * BOTH IDS MUST BE REAL. A null holder is a lock written before 0348, or by a
 * path with no authenticated user, and it is never taken over - absence is the
 * stricter answer and the only safe reading of "we do not know whose this is".
 */
export function soEditLeaseTakeoverAllowed(
  holderUserId: number | string | null | undefined,
  callerUserId: number | string | null | undefined,
): boolean {
  if (holderUserId == null || callerUserId == null) return false;
  if (String(holderUserId).trim() === '' || String(callerUserId).trim() === '') return false;
  return Number.isFinite(Number(holderUserId))
    && Number.isFinite(Number(callerUserId))
    && Number(holderUserId) === Number(callerUserId);
}

const MESSAGE: Record<SoEditLeaseRefusal, string> = {
  held: 'Someone else is saving this order right now. The lock clears itself within a minute — '
    + 'wait, then press Save again. Your changes are still here.',
  expired: 'The lock from an earlier save on this order has expired, so this save cannot use it. '
    + 'Reload the order and save again — your changes are still here.',
  missing: 'This screen tried to save without taking the edit lock first. Reload the order and '
    + 'save again — your changes are still here.',
};

export const soCallerUserId = (c: { get: (k: string) => any }): number | null => {
  const id = Number(c.get('houzsUser')?.id);
  return Number.isFinite(id) ? id : null;
};

export const soEditLeaseRefusal = (reason: SoEditLeaseRefusal) => ({
  error: 'so_edit_lease_conflict',
  reason,
  message: MESSAGE[reason],
} as const);

export type SoEditLeaseRow = {
  edit_lease_token?: string | null;
  edit_lease_expires_at?: string | null;
};

export const activeSoEditLease = (row: SoEditLeaseRow | null | undefined): string | null => {
  const token = row?.edit_lease_token ?? null;
  const expires = row?.edit_lease_expires_at ? Date.parse(row.edit_lease_expires_at) : NaN;
  return token && Number.isFinite(expires) && expires > Date.now() ? token : null;
};

export function soHeaderLeaseIntent(
  body: Record<string, unknown>,
  row: (SoEditLeaseRow & { edit_lease_user_id?: number | string | null }) | null | undefined,
  hasFieldChanges: boolean,
  callerUserId: number | null,
): {
  reserve: boolean; complete: boolean; token: string; active: string | null;
  takeover: string | null; refusal: 'invalid' | 'held' | null;
} {
  const reserve = body['reserveLineWrites'] === true;
  const token = typeof body['lineWriteLeaseToken'] === 'string' ? body['lineWriteLeaseToken'].trim() : '';
  const complete = body['completeLineWrites'] === true || (!reserve && !hasFieldChanges && token !== '');
  const active = activeSoEditLease(row);
  const starts = reserve || token === '';
  const takeover = active && active !== token && starts
    && soEditLeaseTakeoverAllowed(row?.edit_lease_user_id, callerUserId) ? active : null;
  const refusal = (reserve || complete) && token.length < 16 ? 'invalid'
    : active && active !== token && !takeover ? 'held' : null;
  return { reserve, complete, token, active, takeover, refusal };
}

export const soLineWriteLeaseMatches = (
  row: SoEditLeaseRow | null | undefined,
  supplied: string,
): boolean => Boolean(supplied) && activeSoEditLease(row) === supplied;
