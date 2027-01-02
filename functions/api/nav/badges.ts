import { type Env, one, json, nowIso } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { MYT_DATE } from '../../_lib/ops';
import { CLEAN_KINDS_SQL, LIVE_STAY_SQL } from '../../_lib/cleaning';
import { overdueCleans } from '../../_lib/cleanOverdue';
import { waitingCount, approvalsEnabled } from '../../_lib/approvals';
import { can, levelsFor } from '../../_lib/access';
import { STAY_SQL, GUEST_REVIEW_WINDOW_OPEN_SQL } from '../../_lib/reviewStays';
import { GUEST_REVIEW_WINDOW_DAYS } from '../../../src/lib/reviewRules';
import { officeWaitingSql } from '../../_lib/maintenance';
import { forwardClaims } from '../../_lib/claimsForward';
import { unreadNotifications } from '../../_lib/unreadNotifications';
import { waitingPinRequests } from '../../_lib/pinRequests';

/** Payment requests and claims waiting for finance to pay, from the engine (chew, 19 Nov 2026). 0 when the engine is
 *  slow, unreachable or refuses: a menu count is never worth holding the menu up for. */
async function paymentRequestsWaiting(env: Env, session: Parameters<typeof forwardClaims>[1]): Promise<number> {
  const ask = forwardClaims(env, session, 'GET', '/finance-waiting')
    .then(async r => (r.ok ? Number((await r.json<{ count?: number }>()).count ?? 0) : 0)).catch(() => 0);
  const n = await Promise.race([ask, new Promise<number>(done => setTimeout(() => done(0), 3000))]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// toISOString()'s text form made by Postgres, so a statement needs no `?` value for it (db.ts PER_REQUEST).
const isoTextSql = (at: string) => `to_char((${at}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-MY')} ${n === 1 ? one : many}`;

const MAX_NAMES_IN_ALERT = 3;

function joinedNames(names: string[]): string {
  const shown = names.length > MAX_NAMES_IN_ALERT ? [...names.slice(0, 2), `${names.length - 2} others`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.slice(-1).join('')}` : shown.join('');
}

/** GET /api/nav/badges — live counts for the side menu: today's check-ins and checkouts, open clean jobs up to today, maintenance jobs waiting for the office, unread inbox
 *  threads, statements finalised but not sent (finance roles only), the channel sync state, and `alerts`: the
 *  same live events as a short list for the bell, each with where to go. One request feeds the whole shell. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return json({ today: 0, cleaning: 0, maintenance: 0, inbox: 0, reviews: 0, statements: 0, channels: { units: 0, lastSentAt: null, failed: 0 }, alerts: [] });

  // Each count and alert follows the role's level for the area it points into, so nobody is shown a count of
  // records they cannot open or an alert whose link answers "no access".
  const lv = await levelsFor(env, session);
  const sees = (area: string) => session.role === 'management' || lv[area] !== 'none';
  // Only those who open the company ledger see its Payment requests entry, so only they are asked for its count.
  // Asked before any database read: the engine's answer depends on none of them.
  const paymentRequestsAsk = sees('ledger') ? paymentRequestsWaiting(env, session) : 0;

  // Maintenance counts what waits for the office (Maintenance > Waiting for office, the task flow's step 3), not every
  // open job: the technicians pick those up themselves.
  const office = await officeWaitingSql(env);
  // Every menu load and every open tab once a minute asks this: the reads go out together, not one after another.
  // Those with a `?` value go last, so they hold back none of the others (db.ts PER_REQUEST).
  const [c, ch, approvals, approvalsOn, rv, overdueCleanCount, paymentRequests, pinRequests, notifications, aiPending] = await Promise.all([one<{ today: number; cleaning: number; overdue: number; maintenance: number; inbox: number; statements: number; payouts_failed: number; payouts_pending: number; mail_failed: number }>(env, `
    SELECT
      (SELECT count(*)::int FROM reservations r WHERE ${LIVE_STAY_SQL('r')} AND r.check_in = to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))
        + (SELECT count(*)::int FROM reservations r WHERE ${LIVE_STAY_SQL('r')} AND r.check_out = to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')) AS today,
      (SELECT count(*)::int FROM tasks WHERE state != 'resolved' AND kind IN ${CLEAN_KINDS_SQL}
         AND ${MYT_DATE('COALESCE(scheduled_for, due_at, created_at)')} <= to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')) AS cleaning,
      (SELECT count(*)::int FROM tasks WHERE state != 'resolved' AND kind NOT IN ${CLEAN_KINDS_SQL} AND (state = 'overdue' OR (due_at IS NOT NULL AND due_at < ${isoTextSql('now()')}))) AS overdue,
      (SELECT count(*)::int FROM maintenance_issues m WHERE ${office}) AS maintenance,
      (SELECT count(*)::int FROM message_threads WHERE is_read = 0) AS inbox,
      (SELECT count(*)::int FROM owner_statements WHERE state = 'finalised') AS statements,
      (SELECT count(*)::int FROM payouts WHERE state = 'failed') AS payouts_failed,
      (SELECT count(*)::int FROM payouts WHERE state = 'pending') AS payouts_pending,
      (SELECT count(*)::int FROM notification_log WHERE state = 'failed' AND queued_at >= ${isoTextSql("now() - interval '7 days'")}) AS mail_failed`),
    // The header's channel chip: units really connected to a booking site, when the last update was accepted,
    // and how many updates Channex refused.
    one<{ units: number; last_sent: string | null; failed: number }>(env, `
    SELECT (SELECT count(DISTINCT unit_id)::int FROM channex_channels) AS units,
           (SELECT max(called_at) FROM channex_calls WHERE status BETWEEN 200 AND 299) AS last_sent,
           (SELECT count(*)::int FROM channex_outbox o WHERE o.status = 'failed' AND o.unit_id IN (SELECT unit_id FROM channex_channels)) AS failed`),
    waitingCount(env, session), approvalsEnabled(env),
    // Its own read, so a database without migration 0203 (guest_reviews) still gets every other count.
    one<{ reviews_reply: number; reviews_due: number }>(env, `SELECT
      (SELECT count(*)::int FROM reviews WHERE reply IS NULL) AS reviews_reply,
      (SELECT count(*)::int FROM reservations r WHERE r.channel = 'airbnb' AND ${STAY_SQL}
         AND r.check_out <= to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')
         AND r.check_out >= to_char((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - ${GUEST_REVIEW_WINDOW_DAYS}, 'YYYY-MM-DD')
         AND ${GUEST_REVIEW_WINDOW_OPEN_SQL}
         AND NOT EXISTS (SELECT 1 FROM guest_reviews gr WHERE gr.reservation_id = r.id AND gr.state = 'sent')) AS reviews_due`).catch(() => null),
    // Cleaning jobs follow the one overdue rule (src/lib/cleanOverdue.ts), not their due time or a stored state.
    overdueCleans(env, Date.now()).then(cleans => cleans.length),
    paymentRequestsAsk,
    can(session, 'operations', 'full') ? waitingPinRequests(env).catch(() => []) : [],
    unreadNotifications(env, session.userId),
    // The person's own AI actions waiting for their approval in the ERP (security review round 2; the Connect rule).
    // 0 when its table is missing or on any error: a menu count never holds the menu up.
    one<{ n: number }>(env, `SELECT count(*) AS n FROM mcp_pending_actions
      WHERE user_id = ? AND tier = 'high' AND armed_at IS NOT NULL AND used_at IS NULL AND expires_at > ?`, session.userId, nowIso()).catch(() => null)]);
  const channels = { units: ch?.units ?? 0, lastSentAt: ch?.last_sent ?? null, failed: ch?.failed ?? 0 };
  const n = { ...c!, overdue: c!.overdue + overdueCleanCount };
  const money = sees('finance');
  const ops = sees('operations'), cleans = sees('cleaning'), repairs = sees('maintenance');
  const inbox = sees('comms') ? n.inbox : 0, sync = sees('integrations');
  // Reviews: reviews waiting for a reply plus Airbnb guests still to be reviewed inside the window.
  const reviewsOn = sees('reviews'), rr = rv?.reviews_reply ?? 0, rd = rv?.reviews_due ?? 0, reviews = reviewsOn ? rr + rd : 0;

  type Alert = { key: string; title: string; body: string; target: string; tone: 'critical' | 'warning' | 'info'; count: number };
  const alerts: Alert[] = [];
  const add = (cond: boolean, a: Alert) => { if (cond) alerts.push(a); };
  add(sees('hr') && pinRequests.length > 0, { key: 'pin_requests', tone: 'critical', count: pinRequests.length, title: pinRequests.length === 1 ? '1 worker is waiting for a new PIN' : `${pinRequests.length} workers are waiting for a new PIN`, body: `${joinedNames(pinRequests.map(request => request.name))} cannot sign in.`, target: '/hr/employees?tab=employee-master' });
  add(approvals > 0, { key: 'approvals', tone: 'warning', count: approvals, title: `${plural(approvals, 'money request')} waiting for your approval`, body: 'Refunds, owner payout runs, Owner Adjustments, large expenses and write-offs.', target: '/finance/approvals' });
  add(ops && n.overdue > 0, { key: 'overdue', tone: 'critical', count: n.overdue, title: `${plural(n.overdue, 'task')} overdue`, body: 'Past the time they were due and not finished.', target: '/operations/today' });
  add(money && n.payouts_failed > 0, { key: 'payouts_failed', tone: 'critical', count: n.payouts_failed, title: `${plural(n.payouts_failed, 'owner payout')} failed`, body: 'Check the bank details, then retry.', target: '/owners?view=payouts&state=failed' });
  add(sync && channels.failed > 0, { key: 'channels', tone: 'critical', count: channels.failed, title: 'Channel updates need attention', body: `${plural(channels.failed, 'update')} refused by the channels.`, target: '/system/integrations' });
  add(money && n.mail_failed > 0, { key: 'mail_failed', tone: 'warning', count: n.mail_failed, title: `${plural(n.mail_failed, 'message')} failed to send this week`, body: 'Emails or WhatsApp messages the provider refused.', target: '/system/messages-not-sent' });
  add(money && n.statements > 0, { key: 'statements', tone: 'warning', count: n.statements, title: `${plural(n.statements, 'statement')} final, not sent`, body: 'Owners cannot see them until they are sent.', target: '/owners?view=statements&state=finalised' });
  add(money && n.payouts_pending > 0, { key: 'payouts_pending', tone: 'info', count: n.payouts_pending, title: `${plural(n.payouts_pending, 'owner payout')} waiting for a payout run`, body: 'Start a run once the transfers are made at the bank.', target: '/owners?view=payouts&state=pending' });
  add(reviewsOn && rd > 0, { key: 'reviews_due', tone: 'info', count: rd, title: `${plural(rd, 'Airbnb guest')} to review`, body: `Airbnb closes the review ${GUEST_REVIEW_WINDOW_DAYS} days after checkout.`, target: '/performance/reviews?tab=guests' });
  add(reviewsOn && rr > 0, { key: 'reviews_reply', tone: 'info', count: rr, title: `${plural(rr, 'review')} waiting for a reply`, body: 'Guests and future guests read your replies.', target: '/performance/reviews?tab=all&reply=needs_reply' });
  add(repairs && n.maintenance > 0, { key: 'maintenance_office', tone: 'warning', count: n.maintenance, title: `${plural(n.maintenance, 'maintenance job')} waiting for the office`, body: 'Damage reports to sort, jobs that need a contractor and technicians asking for support.', target: '/operations/maintenance?tab=office' });
  add(inbox > 0, { key: 'inbox', tone: 'info', count: inbox, title: `${plural(inbox, 'unread conversation')}`, body: 'Guest messages waiting for a reply.', target: '/communication/inbox' });

  const aiApprovals = Number(aiPending?.n ?? 0);
  add(aiApprovals > 0, { key: 'ai_approvals', tone: 'warning', count: aiApprovals, title: `${plural(aiApprovals, 'AI action')} waiting for your approval`, body: 'Proposed in your AI app; nothing happens until you approve it here.', target: '/system/ai-connector?approvals=1' });

  // Today counts the day's check-ins and checkouts; Cleaning counts the open clean jobs up to today (carried-over ones included).
  return json({
    channels, today: ops ? n.today : 0, reviews, cleaning: cleans ? n.cleaning : 0, maintenance: repairs ? n.maintenance : 0, inbox,
    statements: money ? n.statements : 0, approvals, approvalsOn, alerts, paymentRequests, aiApprovals, notifications,
  });
};
