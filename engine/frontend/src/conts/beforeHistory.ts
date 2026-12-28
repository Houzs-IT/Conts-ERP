/* Conts: what a record from before its history was kept can still say (owner, 28 Dec 2026: before anybody changes an odd
   entry, find out who entered it). When it was entered is on the record itself; who entered it is not, and the drawer says
   so. The account the record is stamped with is the shared one every call runs as, so its name is never shown as a
   person's. A bill does keep the name of whoever posted or cancelled it. */
import type { AuditLogEntry } from '../components/audit/audit-labels';
import { fmtDateTime } from '../vendor/shared/format';

export type RecordStamps = {
  created_at?: string | null;
  posted_at?: string | null; posted_by?: string | null;
  cancelled_at?: string | null; cancelled_by?: string | null;
};

const AN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const said = (done: 'Entered' | 'Posted' | 'Cancelled', at: string | null | undefined, by?: string | null): string => {
  const when = at ? `${done} on ${fmtDateTime(at)}` : done;
  return by && !AN_ID.test(by) ? `${when} by ${by}.` : `${when}. Who ${done.toLowerCase()} it was not recorded.`;
};

/** The sentences, newest first as the drawer lists its rows. None once the history itself says who entered it. */
export function beforeHistory(record: RecordStamps, entries: ReadonlyArray<Pick<AuditLogEntry, 'action'>>): string[] {
  const kept = (action: string): boolean => entries.some((e) => e.action === action);
  if (kept('CREATE')) return [];
  return [
    ...(record.cancelled_at && !kept('CANCEL') ? [said('Cancelled', record.cancelled_at, record.cancelled_by)] : []),
    ...(record.posted_at && !kept('POST') ? [said('Posted', record.posted_at, record.posted_by)] : []),
    said('Entered', record.created_at),
  ];
}
