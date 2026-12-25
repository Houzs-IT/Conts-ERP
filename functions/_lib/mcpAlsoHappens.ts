/**
 * What else a change does by itself, one short sentence for each thing a person cares about. Every line was read from
 * the handler that does the work (not from a summary or a note), and is said only when THIS change causes it: it often
 * depends on what the record is now and what it is becoming. Nothing is said when it is not certain.
 */
type Sent = Record<string, unknown>;
type Line = string | false | null | undefined;
type Effect = (sent: Sent, before: Sent, last: string) => Line[];

const lc = (v: unknown) => String(v ?? '').toLowerCase();
const stateOf = (r: Sent) => lc(r.state ?? r.status);

const OPEN_AGAIN = 'If the unit is linked to channels, those dates open there again.';
const CLOSED = 'If the unit is linked to channels, those dates are closed there.';
const CANCEL: Line[] = [OPEN_AGAIN, 'Cleaning and check-in preparation jobs that nobody has picked up are removed.', 'The people working on this reservation are told.'];
const SIGN_OUT = 'It signs them out everywhere.';

/** A reservation moving from one status to another (bookingLifecycle.ts applyMove). */
function move(to: string, from: string): Line[] {
  if (!to || to === from) return [];
  if (to === 'checked_in') return from === 'checked_out' ? ['The unit is marked as occupied again.', 'A cleaning job that nobody has started is removed.'] : ['The unit is marked as occupied.'];
  if (to === 'checked_out') return ['The unit is marked as needing a clean.', 'A cleaning job is added, unless one is already open or cleaning was called off.', 'The cleaners are told the unit can be cleaned.'];
  if (to === 'cancelled') return CANCEL;
  if (to === 'no_show') return ['If the unit is linked to channels, the nights from today open there again.', ...CANCEL.slice(1)];
  if (to === 'confirmed') {
    if (from === 'checked_in') return ['The unit goes back to ready.'];
    if (from === 'cancelled' || from === 'no_show') return ['The dates are held again, also on linked channels.', 'A cleaning job is planned again.'];
  }
  return [];
}

export const EFFECTS: Readonly<Record<string, Effect>> = {
  reservation_status: (s, b) => move(lc(s.status ?? s.state), stateOf(b)),
  reservations_cancel: (_s, b) => (['cancelled', 'no_show'].includes(stateOf(b)) ? [] : CANCEL),
  reservations_create: () => [CLOSED, 'A cleaning job is planned for the checkout day, unless that day has passed.', 'If the reservation starts or ends today or tomorrow, operations are told.'],
  reservations_dates_update: (_s, b) => [
    stateOf(b) !== 'inquiry' && 'If the unit is linked to channels, the old dates open and the new dates are closed there.',
    stateOf(b) !== 'inquiry' && 'An invoice already issued is voided and a new one is issued.',
    'Cleaning and pass key jobs for this reservation follow the new dates.',
    stateOf(b) !== 'inquiry' && 'The people working on this reservation are told.',
  ],
  reservations_amount_update: (_s, b) => [stateOf(b) !== 'inquiry' && 'An invoice already issued is voided and a new one is issued.', 'The guest is not messaged.'],
  reservation_details: s => [s.checkInTime !== undefined && 'The cleaning job before this check-in shows the new check-in time.'],
  blocks: s => [s.from !== undefined && s.to !== undefined && CLOSED, s.issueId ? 'If the block starts today or earlier, the unit is marked as under repair.' : false],
  rates_bulk: s => [s.dryRun !== true && 'Units linked to channels get the change there as well.'],
  tasks_complete: (_s, b) => [
    ['turnover', 'deep_clean', 'light_clean', 'inspection'].includes(lc(b.kind)) && 'The unit is marked as ready, unless a repair is blocking it.',
    ['turnover', 'deep_clean', 'light_clean'].includes(lc(b.kind)) && 'The cleaning charge is added to the unit.',
  ],
  maintenance_issues_complete: () => ['An amount above RM 0 becomes an expense on the unit.', 'A calendar block made for this repair is lifted.'],
  maintenance_issues_request_approval: () => ['The job changes to Waiting.', 'The owner is asked by email and on the owner portal, if they have a sign-in there.', 'Managers are told.'],
  statements_send: () => ['Each owner is emailed that their statement is ready, with the net payout.', 'A payout is set up for each statement that does not have one yet.'],
  payouts_update: s => (lc(s.state) === 'paid' ? ['The statement is marked as paid.', 'The owner is emailed that the money was transferred.', 'Repair jobs billed to the owner in that statement are marked as collected.']
    : lc(s.state) === 'failed' ? ['The owner is emailed that the payout could not be completed.', 'Finance is told.'] : []),
  payouts_create: () => ['Each payout waits to be paid. No money moves yet.'],
  messages_create: () => ['The guest receives this message.'],
  messages_retry: () => ['The message is sent to the guest again.'],
  reviews_reply: () => ['If the review is linked to the channel, the reply is posted there for everyone to see.'],
  reviews_guest_reviews_decide: (_s, _b, last) => [(last === 'approve' || last === 'retry') && 'The review is sent to the channel.'],
  reviews_guest_reviews_run: () => ['The reviews of guests that the rules choose are sent to the channel.'],
  leaves_decide: () => ['The employee is told, if they have an app sign-in.'],
  payroll_status: s => (lc(s.action) === 'approve' ? ['The employee is told the pay slip is ready, if they have an app sign-in.', 'Salary advances of that month are marked as taken back.']
    : lc(s.action) === 'reopen' ? ['Salary advances of that month count as not yet taken back.'] : []),
  owners_resend_invite: () => ['The owner is emailed a new temporary password. The old one stops working.'],
  owners_invite: () => ['The owner is emailed a sign-in for the owner portal.'],
  owners_reset_email: () => ['The owner is emailed a link to set a new password.'],
  owners_notify: () => ['The owner is emailed that their unit is blocked.'],
  users_resend_invite: () => ['The person is emailed a sign-in.'],
  users_update: (s, b) => [
    s.isActive === false && SIGN_OUT,
    typeof s.email === 'string' && lc(s.email) !== lc(b.email) && 'The old email address is told that the sign-in email changed.',
  ],
  housekeeping_cleaners_access: () => [SIGN_OUT],
  maintenance_technicians_access: () => [SIGN_OUT],
};

/** The lines for one change; [] when nothing else happens or it is not certain. */
export function alsoHappens(actionId: string, a: { body: unknown; before: Sent | null; path: string }): string[] {
  const sent = a.body && typeof a.body === 'object' && !Array.isArray(a.body) ? a.body as Sent : {};
  const last = a.path.split('?')[0].split('/').pop() ?? '';
  return (EFFECTS[actionId]?.(sent, a.before ?? {}, last) ?? []).filter((l): l is string => !!l);
}
