/**
 * Whether the person may still change an IT request's title and details. Only while IT has not picked it up:
 * the Hub's "open" status with no one handling it. Once IT takes it, or after IT answers, the words IT is working
 * from must not change under them (statuses: houzs-hub backend/src/db/schema.ts TICKET_STATUSES).
 */
export function canEditRequest(status: string, assigneeName: string | null): boolean {
  return status === 'open' && assigneeName === null;
}

/** The route and JSON body the edit form sends: the code is URL-encoded, both fields are trimmed. */
export function editRequestCall(code: string, title: string, details: string): { path: string; body: { title: string; description: string } } {
  return { path: `/it-support/tickets/${encodeURIComponent(code)}`, body: { title: title.trim(), description: details.trim() } };
}
