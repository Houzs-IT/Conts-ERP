export const LEGACY_HOLD_STATUS = 'ON_HOLD';

export const HOLD_COLUMNS = 'on_hold, hold_reason, held_at, held_by';

export type HoldableRow = {
  status?: string | null;
  on_hold?: boolean | null;
};

/**
 * Is this document held?
 *
 * TRUE when the marker is on it, OR when its status still carries the legacy
 * `ON_HOLD` label. The second arm is what keeps a pre-0324 row — or a mirrored
 * one — behaving exactly as it did before the flag existed.
 *
 * The caller MUST have selected `on_hold`. A row that never fetched the column
 * reads `undefined`, which is not held, which is the permissive answer — so use
 * `HOLD_COLUMNS` in the select rather than trusting the shape.
 */
export function isDocumentHeld(row: HoldableRow | null | undefined): boolean {
  if (!row) return false;
  if (row.on_hold === true) return true;
  return String(row.status ?? '').toUpperCase() === LEGACY_HOLD_STATUS;
}

export function excludeHeld<Q extends { eq: (col: string, val: unknown) => Q }>(query: Q): Q {
  return query.eq('on_hold', false);
}

export const HELD_OR_TERM = `on_hold.is.true,status.eq.${LEGACY_HOLD_STATUS}`;

export type HoldRequest = { onHold: boolean; reason: string | null };

export function readHoldRequest(body: unknown): HoldRequest | { error: string; reason: string } {
  const b = (body ?? {}) as { onHold?: unknown; on_hold?: unknown; reason?: unknown };
  const raw = b.onHold ?? b.on_hold;
  if (typeof raw !== 'boolean') {
    return {
      error: 'on_hold_required',
      reason: 'Say whether this document is going on hold or coming off it.',
    };
  }
  const reasonRaw = typeof b.reason === 'string' ? b.reason.trim() : '';
  return { onHold: raw, reason: reasonRaw === '' ? null : reasonRaw.slice(0, 500) };
}

export function holdPatch(req: HoldRequest, actorId: string | null): Record<string, unknown> {
  return req.onHold
    ? { on_hold: true, hold_reason: req.reason, held_at: new Date().toISOString(), held_by: actorId }
    : { on_hold: false, hold_reason: null, held_at: null, held_by: null };
}

export function heldRefusal(documentLabel: string, action: string): { error: string; reason: string } {
  return {
    error: 'document_on_hold',
    reason: `This ${documentLabel} is on hold. Take it off hold before you ${action}.`,
  };
}
