/**
 * Whether the person may still change an IT request's title and details. Only while IT has not picked it up:
 * the Hub's "open" status with no one handling it. Once IT takes it, or after IT answers, the words IT is working
 * from must not change under them (statuses: houzs-hub backend/src/db/schema.ts TICKET_STATUSES).
 */
export function canEditRequest(status: string, assigneeName: string | null): boolean {
  return status === 'open' && assigneeName === null;
}
