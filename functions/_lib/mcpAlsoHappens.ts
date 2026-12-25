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
const NOT_REFUNDED = 'Nothing is refunded, and an invoice already issued stays as it is.';
const JOBS_REMOVED = 'Cleaning and check-in preparation jobs that nobody has picked up are removed.';
const HOLDERS_TOLD = 'Anyone still holding a job for it is told.';
const CANCEL: Line[] = [NOT_REFUNDED, OPEN_AGAIN, JOBS_REMOVED, HOLDERS_TOLD];
const SIGN_OUT = 'It signs them out everywhere.';
const NEW_PIN: Effect = () => ['The new PIN is not shown here, so make it on the screen instead.', 'Any old PIN stops working, and they are signed out everywhere.'];
const REACH = 'It is sent if the guest can be reached; otherwise it is only saved.';
const PENALTY_SAVED: Effect = s => [s.submit === true ? 'It is sent for approval straight away.' : 'It is saved as a draft, and nothing comes off pay yet.'];

/** A reservation moving from one status to another (bookingLifecycle.ts applyMove). */
function move(to: string, from: string): Line[] {
  if (!to || to === from) return [];
  if (to === 'checked_in') {
    return from === 'checked_out' ? ['If the unit was waiting for a clean, it is marked occupied again.', 'A cleaning job that nobody has started is removed.'] : ['The unit is marked as occupied.'];
  }
  if (to === 'checked_out') return ['The unit is marked as needing a clean.', 'A cleaning job is added, unless one is already open or cleaning was called off.', 'The assigned cleaner is told, or operations if nobody is assigned.'];
  if (to === 'cancelled') return CANCEL;
  if (to === 'no_show') return [NOT_REFUNDED, 'If the unit is linked to channels, the nights from today open there again.', JOBS_REMOVED, HOLDERS_TOLD];
  if (to === 'confirmed') {
    if (from === 'checked_in') return ['If the unit was marked occupied, it goes back to ready.'];
    if (from === 'cancelled' || from === 'no_show') return ['The dates are held again, also on linked channels.', 'A cleaning job is planned again where this reservation needs one.'];
  }
  return [];
}

export const EFFECTS: Readonly<Record<string, Effect>> = {
  reservation_status: (s, b) => move(lc(s.status ?? s.state), stateOf(b)),
  reservations_cancel: (_s, b) => (['cancelled', 'no_show'].includes(stateOf(b)) ? [] : CANCEL),
  reservations_create: s => [
    CLOSED,
    lc(s.channel) !== 'owner_stay' && 'A cleaning job is planned for the checkout day, unless that day has passed or the unit already has one.',
    'If the reservation starts or ends today or tomorrow, operations are told.',
  ],
  reservations_dates_update: (_s, b) => [
    stateOf(b) !== 'inquiry' && 'If the unit is linked to channels, the old dates open and the new dates are closed there.',
    stateOf(b) !== 'inquiry' && 'An invoice already issued is voided and a new one is issued.',
    'Cleaning and pass key jobs that nobody has started follow the new dates.',
    stateOf(b) !== 'inquiry' && HOLDERS_TOLD,
  ],
  reservations_amount_update: (_s, b) => [stateOf(b) !== 'inquiry' && 'An invoice already issued is voided and a new one is issued.', 'The guest is not messaged.'],
  reservation_details: s => [
    s.checkInTime !== undefined && 'A cleaning job still open for the check-in day shows the new time.',
    s.selfCheckIn === true && 'No pass key job is needed, so one that nobody has started is removed.',
    s.selfCheckIn === false && 'A pass key job is planned where this reservation needs one.',
  ],
  reservations_late_checkout_paid: () => ['The checkout time moves to the later time.', 'The payment is recorded as company income, not the owner\'s.'],
  reservations_mark_paid_out: () => ['Each Airbnb, Booking.com or Agoda reservation still owed is recorded as received in full.'],
  reservations_import: () => ['Each good row becomes a confirmed reservation, and its dates are closed on linked channels.', 'Rows that clash or name no known unit are left out.', 'Cleaning jobs are planned for them.'],
  import_hostplatform_api_create: s => (s.preview === true ? ['This is a preview: nothing is saved.']
    : ['Reservations are added, changed or cancelled to match HostPlatform.', 'Cleaning jobs follow those changes.']),
  blocks: s => [s.from !== undefined && s.to !== undefined && CLOSED, s.issueId ? 'If the block starts today or earlier, the unit is marked as under repair.' : false],
  rates_bulk: s => [s.dryRun !== true && 'Units linked to channels get the change there as well.'],
  tasks_complete: (_s, b) => (stateOf(b) === 'resolved' ? [] : [
    ['turnover', 'deep_clean', 'light_clean', 'inspection'].includes(lc(b.kind)) && 'The unit is marked as ready, unless a repair is blocking it.',
    ['turnover', 'deep_clean', 'light_clean'].includes(lc(b.kind)) && 'A cleaning charge is added if one applies and the month is still open.',
  ]),
  maintenance_issues_complete: (s, b) => (stateOf(b) === 'resolved' ? [] : [
    Number(s.finalAmount) > 0 && 'If the job is on a unit, the amount becomes a cost on that unit.',
    s.finalAmount === 0 && 'RM 0 also removes a cost left from an earlier finish of this job.',
    'A calendar block made for this repair is lifted, and a unit nothing else blocks goes back to ready.',
    'The person who reported it is told.',
  ]),
  maintenance_issues_request_approval: () => ['The job changes to Waiting.', 'If the owner has a portal sign-in, they are asked there, and by email where email is set up.', 'Managers are told.'],
  statements_adjust: (_s, b) => ['The owner\'s net payout changes by this amount.', stateOf(b) === 'provisional' && 'If the month is generated again while this is a draft, this line is removed.'],
  statements_finalise: () => ['Only drafts that are ready become final; the others stay drafts.', 'From November 2026 on, the owners\' amounts are then recorded in the books.'],
  statements_send: () => ['Only statements marked final are sent.', 'Their owners are emailed the net payout, if email is set up.', 'A payout is set up for each one that does not have one yet.'],
  payouts_update: s => (lc(s.state) === 'paid' ? ['The statement is marked as paid.', 'The owner is emailed that the money was transferred.', 'Repair jobs billed to the owner in that statement are marked as collected.']
    : lc(s.state) === 'failed' ? ['The owner is emailed that the payout could not be completed.', 'Finance is told.'] : []),
  payouts_create: () => ['Each payout waits to be paid. No money moves yet.'],
  payouts_run: () => ['No money is sent: finance makes the transfers at the bank, then marks each payout paid.', 'If approvals are switched on, the run waits for approval first.'],
  airbnb_recon_journal: () => ['The entry is posted in the books, once for each payout.'],
  airbnb_recon_journal_accounts: () => ['Entries already posted keep their accounts.'],
  messages_create: s => (lc(s.kind) === 'access_details' && s.reservationId
    ? ['What is sent is the unit\'s access details, not this text.', REACH] : [REACH]),
  messages_retry: () => ['The message is sent again if the guest can be reached.'],
  reviews_reply: () => ['If the review is linked to the channel, the reply is posted there for everyone to see.'],
  reviews_guest_reviews_decide: (_s, _b, last) => [(last === 'approve' || last === 'retry') && 'The review is sent now or later, when the channel accepts it.'],
  reviews_guest_reviews_run: () => ['Reviews the rules allow are sent to the channel; others wait for approval.'],
  leaves_decide: () => ['Cleaners and technicians with an app sign-in are told.'],
  payroll_generate: () => ['Draft pay slips for the month are made or refreshed; approved and paid ones stay as they are.', 'If the month is not over, the figures cover the days so far.'],
  payroll_status: s => (lc(s.action) === 'approve' ? ['Salary advances and penalties of that month are marked as taken from pay.', 'Cleaners and technicians with an app sign-in are told the pay slip is ready.']
    : lc(s.action) === 'pay' ? ['A paid pay slip is final and cannot be reopened.']
      : lc(s.action) === 'reopen' ? ['Salary advances and penalties of that month count as not yet taken from pay.'] : []),
  payroll_advances_create: () => ['It is taken off that month\'s pay when the pay slip is approved.'],
  penalties_create: PENALTY_SAVED,
  penalties_set: PENALTY_SAVED,
  penalties_decide: (_s, _b, last) => (last === 'approve' ? ['It comes off the workers\' pay in the chosen months.']
    : last === 'submit' ? ['It waits for approval.'] : last === 'reject' || last === 'revoke' ? ['It goes back to a draft and does not come off pay.'] : []),
  operations_service_prices_import: s => [s.dryRun === true ? 'Nothing is saved: this only shows what would change.'
    : 'New items are added, known items are updated, and changed prices apply from the chosen date.'],
  owners_resend_invite: () => ['The owner is emailed a new temporary password. The old one stops working.'],
  owners_invite: () => ['The owner is emailed a sign-in for the owner portal.'],
  owners_reset_email: () => ['The owner is emailed a link to set a new password.'],
  owners_notify: () => ['The owner is emailed that their unit is blocked.'],
  users_create: () => ['An office account is emailed a sign-in. A cleaner or technician gets a PIN that is not shown here.'],
  users_resend_invite: () => ['The person is emailed a sign-in.'],
  users_reset_link: () => ['The link is not shown here and is not emailed, so make it on the screen instead.'],
  users_update: (s, b) => [
    s.isActive === false && SIGN_OUT,
    s.isActive === false && 'Any cleaner or technician list entry of theirs is switched off too.',
    typeof s.email === 'string' && lc(s.email) !== lc(b.email) && 'The old email address is told that the sign-in email changed.',
    ((s.departmentId !== undefined && s.departmentId !== b.departmentId) || (s.positionId !== undefined && s.positionId !== b.positionId))
      && 'What they can open changes with the new department or position, supply chain screens included.',
  ],
  housekeeping_cleaners_access: NEW_PIN,
  maintenance_technicians_access: NEW_PIN,
};

/** The lines for one change; [] when nothing else happens or it is not certain. */
export function alsoHappens(actionId: string, a: { body: unknown; before: Sent | null; path: string }): string[] {
  const sent = a.body && typeof a.body === 'object' && !Array.isArray(a.body) ? a.body as Sent : {};
  const last = a.path.split('?')[0].split('/').pop() ?? '';
  return (EFFECTS[actionId]?.(sent, a.before ?? {}, last) ?? []).filter((l): l is string => !!l);
}
