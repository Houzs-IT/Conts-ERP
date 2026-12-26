/* What the History drawer lists: one row per thing a person did (card W-E, 26 Dec 2026). */

import type { AuditFieldChange, AuditLogEntry } from './audit-labels';

const isEmpty = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

const sameValue = (a: unknown, b: unknown): boolean =>
  (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b);

/** A field that went from nothing to nothing, or to the value it already had, is not a change. */
export const realChanges = (changes: AuditFieldChange[] | null | undefined): AuditFieldChange[] =>
  (Array.isArray(changes) ? changes : []).filter((c) => !sameValue(c.from, c.to));

const TWIN_MS = 10_000;

const sameChanges = (a: AuditFieldChange[], b: AuditFieldChange[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/* One click the server wrote twice: same person, same action, seconds apart, and neither row says anything the other
   contradicts. A PO cancel is the case found on the walk (W3-36): the cancel handler writes the status change and the
   cancel request writes the reason. Rows that carry different changes (one per edited line) stay apart. */
const isTwin = (a: AuditLogEntry, b: AuditLogEntry): boolean =>
  a.action === b.action
  && (a.actor_name_snapshot ?? '') === (b.actor_name_snapshot ?? '')
  && Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at)) <= TWIN_MS
  && (a.field_changes.length === 0 || b.field_changes.length === 0 || sameChanges(a.field_changes, b.field_changes))
  && (!a.note || !b.note || a.note === b.note);

const merge = (a: AuditLogEntry, b: AuditLogEntry): AuditLogEntry => ({
  ...a,
  field_changes: a.field_changes.length > 0 ? a.field_changes : b.field_changes,
  note: a.note || b.note,
  source: a.source || b.source,
});

/** The rows as the drawer shows them: changes worth reading only, and a twin folded into its other half. */
export function historyRows(entries: readonly AuditLogEntry[]): AuditLogEntry[] {
  const out: AuditLogEntry[] = [];
  for (const e of entries) {
    const row = { ...e, field_changes: realChanges(e.field_changes) };
    const prev = out.at(-1);
    if (prev && isTwin(prev, row)) out[out.length - 1] = merge(prev, row);
    else out.push(row);
  }
  return out;
}
