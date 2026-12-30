/** A cancelled Sales Order is final, so a change request still waiting on it can no longer be approved: applying it would
 *  rewrite lines and money on an order that no longer exists. The approver rejects it instead (Houzs #6191). */
export const SO_CANCELLED_AMENDMENT_REFUSAL = {
  error: 'so_cancelled',
  message: 'This Sales Order has been cancelled, so the amendment cannot be approved. Reject it instead.',
} as const;

export const soIsCancelled = (row: unknown): boolean =>
  String((row as { status?: string | null } | null)?.status ?? '').trim().toUpperCase() === 'CANCELLED';
