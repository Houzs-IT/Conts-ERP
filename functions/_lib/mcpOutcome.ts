/**
 * AI Connector: what an action really did, read from the route's own answer (drill, 25 Dec 2026). A route that works on
 * several records, or saves something and then sends it, answers "success" with the failures inside, and the connector
 * said "Done" whatever they were. One of:
 *   done      everything asked for happened
 *   partly    something was saved, and what was not is named; the action stays recorded as carried out, so nobody runs
 *             the whole of it again
 *   nothing   the route's own answer says no record was touched
 * (A refusal and a server error are not here: mcpChange.ts runChange.) Pure: no I/O.
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export type Outcome = { state: 'done' } | { state: 'partly' | 'nothing'; detail: string };
const DONE: Outcome = { state: 'done' };

const SHOWN = 10;
/** "BK-1: Nothing outstanding.; row 3: Unknown channel." */
function named(left: unknown[]): string {
  const one = (x: unknown): string => {
    if (!isObj(x)) return String(x);
    const who = text(x.ref) || text(x.id) || text(x.taskId) || (x.row !== undefined ? `row ${String(x.row)}` : '');
    const why = (text(x.reason) || text(x.message) || 'no reason given').replace(/\.$/, '');
    return who ? `${who}: ${why}` : why;
  };
  return left.slice(0, SHOWN).map(one).join('; ') + (left.length > SHOWN ? `; and ${left.length - SHOWN} more` : '');
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Several records: how many were done, which were not, and how many asked for the answer does not mention at all. */
function several(made: number, left: unknown[], asked: number | null, one: string, verb: string, many?: string): Outcome {
  const lost = asked === null ? 0 : Math.max(0, asked - made - left.length);
  if (!left.length && !lost && made > 0) return DONE;
  const not = [left.length ? named(left) : '', lost ? `${plural(lost, one, many)} not found, or changed by someone else meanwhile` : ''].filter(Boolean).join('; ');
  if (!made) return { state: 'nothing', detail: `no ${one} was ${verb}${not ? ` (${not})` : ''}` };
  return { state: 'partly', detail: `${plural(made, one, many)} ${verb}, ${left.length + lost} not (${not})` };
}

/** Something saved and then sent: the saved part stands whatever the sending did, so it is never "propose it again". */
function sent(state: unknown, reason: unknown, saved: string, next: string): Outcome {
  if (state === 'sent' || state === undefined || state === null) return DONE;
  const why = text(reason).replace(/\.$/, '');
  if (state === 'queued') return { state: 'partly', detail: `${saved}, and it is waiting to be sent${why ? ` (${why})` : ''}. It has not reached them yet. Do not propose it again` };
  if (state === 'not_linked') return { state: 'partly', detail: `${saved}, but it will not reach them${why ? ` (${why})` : ' (not linked to a channel)'}. Do not propose it again: ${next}` };
  return { state: 'partly', detail: `${saved}, but it was NOT delivered${why ? ` (${why})` : ''}. Do not propose it again: ${next}` };
}

const askedIds = (body: unknown, key: string): number | null => (isObj(body) && Array.isArray(body[key]) ? new Set(body[key] as unknown[]).size : null);
const CHANNEL_FAILED = 'the channels were not told about the dates, so close them there by hand';

/** The routes whose "success" can hold a failure, each read by the keys it really answers with. */
const READERS: Record<string, (r: Obj, body: unknown) => Outcome> = {
  payouts_create: (r, b) => several(num(r.created), list(r.skipped), askedIds(b, 'statementIds'), 'payout', 'created'),
  statements_finalise: (r, b) => several(num(r.finalised), list(r.failed), askedIds(b, 'statementIds'), 'statement', 'made final'),
  statements_send: (r, b) => {
    const o = several(num(r.sent), list(r.failed), askedIds(b, 'statementIds'), 'statement', 'marked sent');
    const mail = list(r.notEmailed);
    if (!mail.length || o.state === 'nothing') return o;
    const said = `the email did not reach ${plural(mail.length, 'owner')} yet (${named(mail)}). Those statements are marked sent already, so do not propose them again: tell the owner another way`;
    return { state: 'partly', detail: o.state === 'done' ? said : `${o.detail}; ${said}` };
  },
  reservations_mark_paid_out: (r, b) => several(num(r.recorded), list(r.skipped), askedIds(b, 'ids'), 'reservation', 'marked paid out'),
  reservations_import: (r, b) => {
    const o = several(num(r.created), list(r.failed), isObj(b) && Array.isArray(b.rows) ? b.rows.length : null, 'reservation', 'imported');
    const ch = isObj(r.effects) && isObj(r.effects.channels) ? num(r.effects.channels.failed) : 0;
    if (!ch || o.state === 'nothing') return o;
    const said = `for ${plural(ch, 'reservation')} ${CHANNEL_FAILED}`;
    return { state: 'partly', detail: o.state === 'done' ? said : `${o.detail}; ${said}` };
  },
  reservations_create: r => channelHeld(r),
  reservations_duplicate: r => channelHeld(r),
  rates_bulk: r => {
    if (r.dryRun === true) return { state: 'nothing', detail: 'this was only a trial (dryRun), so no price was changed' };
    const skip = isObj(r.skipped) ? Object.entries(r.skipped).filter(([, n]) => num(n) > 0).map(([c, n]) => `${plural(num(n), 'unit')} not connected to ${c}`).join(', ') : '';
    if (!num(r.written)) return { state: 'nothing', detail: `no price was changed${skip ? ` (${skip})` : ''}` };
    const bad = [skip, num(r.syncFailed) ? `the new prices of ${plural(num(r.syncFailed), 'unit')} could not be sent to the channels` : ''].filter(Boolean).join('; ');
    return bad ? { state: 'partly', detail: `prices saved; ${bad}` } : DONE;
  },
  housekeeping_cleaning_invoices_create: r => several(list(r.invoices).length, list(r.failed), null, 'invoice', 'made'),
  housekeeping_plan: r => (num(r.skipped) ? several(num(r.created), [{ reason: `${plural(num(r.skipped), 'reservation')} needed no new job, or could not take one` }], null, 'cleaning job', 'planned') : num(r.created) ? DONE : { state: 'nothing', detail: 'no cleaning job was planned' }),
  expenses_clean_charges: r => several(list(r.charged).length, list(r.skipped), null, 'cleaning job', 'charged'),
  expenses_utilities_payment_requests_split: r => (r.stopped || num(r.left) ? { state: 'partly', detail: `${plural(list(r.made).length, 'bill')} moved to its own request, ${num(r.left)} still to go${text(r.stopped) ? ` (${text(r.stopped).replace(/\.$/, '')})` : ''}` } : DONE),
  messages_create: r => sent(r.delivery, r.reason, 'the message is saved', 'open Messages in the ERP and press Retry there'),
  messages_retry: r => sent(r.delivery, r.reason, 'the message is saved', 'check it in Messages in the ERP'),
  reviews_reply: r => (r.post === null ? { state: 'partly', detail: 'the reply is saved here only: this review is not linked to a channel, so guests will not see it there' }
    : isObj(r.post) ? sent(r.post.state, r.post.reason, 'the reply is saved', 'open Reviews in the ERP and send it from there') : DONE),
  owners_notify: r => sent(r.delivery, r.reason, 'the notice is recorded', 'tell the owner another way'),
  owners_invite: r => sent(r.delivery, r.reason, 'the owner has a login', 'use Resend invitation on the owner\'s page'),
  owners_resend_invite: r => sent(r.delivery, r.reason, 'the invitation was made again', 'check the owner\'s email address'),
  owners_reset_email: r => sent(r.delivery, r.reason, 'the reset link was made', 'check the owner\'s email address'),
  users_create: r => sent(r.delivery, r.reason, 'the account is created', 'use Resend invitation on the Users page'),
  users_resend_invite: r => sent(r.delivery, r.reason, 'the invitation was made again', 'check the person\'s email address'),
};
function channelHeld(r: Obj): Outcome {
  return isObj(r.effects) && r.effects.channel === 'failed' ? { state: 'partly', detail: `the reservation is saved, but ${CHANNEL_FAILED}. Do not propose it again` } : DONE;
}
export const OUTCOME_READERS: readonly string[] = Object.keys(READERS);

export function outcomeOf(entryId: string, reply: unknown, body: unknown): Outcome {
  const read = READERS[entryId] as ((r: Obj, body: unknown) => Outcome) | undefined;
  return read && isObj(reply) ? read(reply, body) : DONE;
}

/** After an error once the change was sent: nobody knows whether it was saved. */
export const UNKNOWN = 'It is not known whether it was done: the ERP failed while saving. Open the record and check before trying again.';
