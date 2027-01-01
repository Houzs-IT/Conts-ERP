import { type Env, all, one, nowIso } from './db';
import { channexConfigured, channexListWebhooks } from './channex';
import { OVERDUE_TASKS_SQL, SWEEP_MARKS_STATES, UNREADABLE_DUE_TASKS_SQL, mytDayOf } from './taskDue';
import { dayInMalaysia } from './format';
import { overdueCleans } from './cleanOverdue';
import { hostplatformConfigured, hostplatformProperties } from './hostplatform';
import { accountCounts } from '../../src/lib/accountState';
import { hasColumn } from './auth';
import { NOT_A_TWIN } from './auditFeed';

/** Audit actions worth a second look: accounts and passwords, settings, money leaving, and anything deleted
 *  or cleared. A SQL condition on audit_log.action, shared by the health counts and the audit feed. */
export const SENSITIVE_SQL = `(action LIKE 'user.%' OR action LIKE 'account.%' OR action LIKE 'settings.%' OR action LIKE 'payout.%'
  OR action LIKE '%.delete' OR action LIKE 'data.%' OR action LIKE '%fail%')`;

export const RANGES: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };

export type Status = 'ok' | 'warning' | 'critical' | 'off';
/** One stat card: `value` is the large figure, `summary` the line under it. `notSetUp`: switched off because its keys or
 *  connection were never set up, which is not a fault (Channex stays off on purpose until the cutover): the page lists it
 *  on its own neutral line, never in the band or under What needs attention. */
export interface Check { key: string; label: string; value: string; status: Status; summary: string; detail?: string; link?: { label: string; path: string }; notSetUp?: true }

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a recorded failure means in plain words. Keep in sync with the `*_failed` audit actions. */
const PROBLEM: Record<string, string> = {
  'channex.push_failed': 'An update to the channels was refused',
  'channex.enqueue_failed': 'An update for the channels could not be set to send',
  'channex.initial_push_failed': "A unit's first send to Channex did not go through",
  'channex.booking_feed_failed': 'Reservations could not be read from Channex',
  'channex.message_push_failed': 'A guest message could not be sent',
  'channex.review_reply_push_failed': 'A review reply could not be sent',
  'unit.import_undo_failed': 'A failed Airbnb import could not be undone',
};

export const SCHEDULED_JOB_NAMES: Record<string, string> = {
  channexOutbox: 'Channex sending',
  hubHealthReport: 'Health report to the IT Hub',
  hostplatformPull: 'HostPlatform reservation pull',
  autoGuestLeft: 'Marking guests as left',
  engineMailOutbox: 'Supply chain email retry',
  meetingMail: 'Meeting emails',
  drainOutbox: 'Email and WhatsApp sending',
  repairBlockSweep: 'Releasing repair blocks',
  guestReviewSweep: 'Airbnb guest reviews',
  lateIncomeSweep: 'Late income check',
  aiBriefTick: 'Morning briefs and alerts',
  overdueSweep: 'Overdue jobs check',
  forgottenClockOuts: 'Forgotten clock-outs check',
  hostplatformSweep: 'Hourly HostPlatform check',
  passKeyUrgencySweep: 'Pass key urgency check',
  meetingsDirectory: 'Meeting staff list',
  dailyDigest: 'Daily summary notice',
  mcpQuestionRetention: 'AI question clean-up',
};

const spaced = (dotted: string): string => dotted.replace(/[._]/g, ' ');

export function describeFailure(action: string, recordId: string, noticeKind?: string): string {
  if (action === 'cron.failed') return `Job failed: ${SCHEDULED_JOB_NAMES[recordId] ?? recordId}`;
  if (action === 'notification.failed' && noticeKind) return `Notice not sent: ${spaced(noticeKind)}`;
  return PROBLEM[action] ?? spaced(action);
}

/** Channex's public status page. Conts reaches Booking.com, Airbnb and Agoda through Channex, so the states it
 *  publishes for each channel are the ones that matter here (it recorded the Booking.com outage of 22 Oct 2026
 *  the same morning). Names as Channex spells them; `API` is Channex itself. */
const CHANNEL_STATUS_URL = 'https://status.channex.io/index.json';
const WATCHED: [name: string, label: string][] = [['API', 'Channex'], ['Booking.com', 'Booking.com'], ['Airbnb', 'Airbnb'], ['Agoda', 'Agoda']];

/** What a provider's answer to a read with our key says about the key (CONTS-0005). A refusal (4xx, other than
 *  "too many requests") means the key or the id beside it no longer works; no answer or a 5xx says nothing about it. */
export type KeyAnswer = 'accepted' | 'refused' | 'unknown';
export const keyAnswer = (status: number): KeyAnswer =>
  status >= 200 && status < 300 ? 'accepted' : status >= 400 && status < 500 && status !== 429 ? 'refused' : 'unknown';

/** The fault kinds the card names, in the order it names them (src/lib/errorText.ts). */
const FAULTS: [kind: string, label: string][] = [
  ['crash', 'Crashed'], ['5xx', 'Server errors'], ['unhandled', 'Screen errors'], ['timeout', 'No answer in time'], ['slow', 'Slow'],
  ['retried', 'Worked on the second try'],
];

interface Fault { kind: string; at: string; n: number; message: string; status: number | null; happened_at: string }

/** One screen or address on the card: how often, and the time, status and message of its newest report. A message can
 *  hold a name, so the report that leaves this system takes only the error's type. */
function faultLine(f: Fault, words: 'message' | 'type'): string {
  const t = new Date(Date.parse(f.happened_at) + 8 * HOUR).toISOString();
  // A request that failed carries no words of its own: its message is only the status and address again.
  const repeat = f.message === `${f.status ?? ''} ${f.at}`.trim();
  const said = words === 'type' ? /^[A-Za-z]*(?:Error|Exception)(?=:|$)/.exec(f.message)?.[0]
    : repeat ? '' : f.message.length > 120 ? `${f.message.slice(0, 120)}...` : f.message;
  return [`${f.at} (${f.n}; last ${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}`, f.status && `status ${f.status}`, said]
    .filter(Boolean).join('; ') + ')';
}

/** Screens that could not be drawn in the last 24 hours, as the browsers reported them (migration 0544). One person
 *  reloading a broken screen is a warning; five people, or twenty times, is an outage of that screen. A read that
 *  worked on its second try is named but not counted: the person saw no error. */
export async function screenCrashes(env: Env, words: 'message' | 'type'): Promise<Check> {
  const card = (c: Omit<Check, 'key' | 'label'>): Check => ({ key: 'screens', label: 'Screen crashes (24 h)', ...c });
  if (!(await hasColumn(env, 'client_errors', 'id'))) return card({ value: '—', status: 'off', summary: 'Not recorded yet' });
  const s = await one<{ crashes: number; pages: number; people: number; other: number }>(env, `
    SELECT COALESCE(sum(count) FILTER (WHERE kind = 'crash'), 0)::int AS crashes,
           count(DISTINCT page) FILTER (WHERE kind = 'crash')::int AS pages,
           count(DISTINCT user_label) FILTER (WHERE kind = 'crash')::int AS people,
           COALESCE(sum(count) FILTER (WHERE kind NOT IN ('crash', 'retried')), 0)::int AS other
    FROM client_errors WHERE happened_at >= ?`, ago(DAY));
  const crashes = s?.crashes ?? 0;
  // The top 3 of each kind, by screen (crashes, screen errors) or by the address asked for. Addresses have record ids
  // already taken out (src/lib/errorText.ts cleanAddress). Message, status and time all come from the newest row.
  const worst = await all<Fault>(env, `
    SELECT kind, at, n, message, status, happened_at FROM (
      SELECT kind, at, n, message, status, happened_at, row_number() OVER (PARTITION BY kind ORDER BY n DESC, at) AS rank
      FROM (SELECT kind, at, message, status, happened_at,
                   sum(count) OVER (PARTITION BY kind, at)::int AS n,
                   row_number() OVER (PARTITION BY kind, at ORDER BY happened_at DESC, id DESC) AS newest
            FROM (SELECT id, kind, CASE WHEN kind IN ('crash', 'unhandled') THEN page ELSE api END AS at, message, status, happened_at, count
                  FROM client_errors WHERE happened_at >= ?) x
            WHERE at <> '') y
      WHERE newest = 1) z
    WHERE rank <= 3 ORDER BY kind, rank`, ago(DAY));
  const named = (kind: string) => worst.filter(w => w.kind === kind).map(w => faultLine(w, words)).join(', ');
  const detail = [
    ...FAULTS.map(([kind, label]) => named(kind) && `${label}: ${named(kind)}.`),
    (s?.other ?? 0) > 0 && `${plural(s!.other, 'other fault')} on screens (errors, failed or slow requests) also recorded.`,
  ].filter(Boolean).join(' ') || undefined;
  if (!crashes) return card({ value: '0', status: 'ok', summary: 'No screen failed to show', detail });
  return card({
    value: String(crashes), status: s!.people >= 5 || crashes >= 20 ? 'critical' : 'warning',
    summary: `${plural(crashes, 'crash', 'crashes')} on ${plural(s!.pages, 'screen')} for ${plural(s!.people, 'person', 'people')}`, detail,
  });
}

/** What failed in the last 7 days: the newest 20, and how many there really were. A wrong password or code is a person's
 *  slip, kept in History, and not a fault of the system: 14 of the 20 shown on 28 Dec 2026 were that. */
export async function failures(env: Env) {
  const where = "action LIKE '%fail%' AND action <> 'auth.sign_in_failed' AND occurred_at >= ?";
  const recent = await all<{ occurred_at: string; action: string; entity_table: string; entity_id: string; after_state: string | null }>(env,
    `SELECT occurred_at, action, entity_table, entity_id, after_state FROM audit_log WHERE ${where} ORDER BY occurred_at DESC LIMIT 20`, ago(7 * DAY)).catch(() => []);
  const n = await one<{ day: number; week: number }>(env,
    `SELECT count(*) FILTER (WHERE occurred_at >= ?)::int AS day, count(*)::int AS week FROM audit_log WHERE ${where}`, ago(DAY), ago(7 * DAY)).catch(() => null);
  return { recent, lastDay: n?.day ?? recent.filter(r => r.occurred_at >= ago(DAY)).length, lastWeek: n?.week ?? recent.length };
}

/** The size of the database, for the trend the IT Hub keeps of it. There is no agreed limit, so it never raises
 *  anything; a size that cannot be read is "off", not a fault of the system. */
export async function databaseSize(env: Env): Promise<Check> {
  const card = (c: Omit<Check, 'key' | 'label'>): Check => ({ key: 'db_size', label: 'Database size', ...c });
  // The review copy shares its database with the company's: it shows an invented size.
  const s = env.REVIEW ? { bytes: 1.2 * 1024 ** 3 } : await one<{ bytes: number }>(env, 'SELECT pg_database_size(current_database()) AS bytes').catch(() => null);
  if (!s?.bytes) return card({ value: '—', status: 'off', summary: 'Could not be read' });
  return card({ value: `${(s.bytes / 1024 ** 3).toFixed(1)} GB`, status: 'ok', summary: 'Size of the whole database today' });
}

/** Email sends in the last 24 hours. A failed send keeps no time of failure, so it is dated by when it was queued. */
export async function emails24h(env: Env): Promise<Check> {
  const s = await one<{ sent: number; failed: number }>(env, `
    SELECT count(*) FILTER (WHERE state = 'sent' AND sent_at >= ?)::int AS sent,
           count(*) FILTER (WHERE state = 'failed' AND queued_at >= ?)::int AS failed
    FROM notification_log WHERE channel = 'email'`, ago(DAY), ago(DAY));
  const sent = s?.sent ?? 0, failed = s?.failed ?? 0;
  return { key: 'emails_24h', label: 'Emails (24 h)', value: String(sent), status: failed > 0 ? 'warning' : 'ok', summary: `${sent} sent · ${failed} failed` };
}

/** Asks a provider for something harmless with the key; never throws. */
async function askWithKey(url: string, headers: Record<string, string>): Promise<{ answer: KeyAnswer; status: number; name?: string }> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(8_000) });
    const body = await res.json().catch(() => null) as { name?: string } | null;
    return { answer: keyAnswer(res.status), status: res.status, name: body?.name };
  } catch {
    return { answer: 'unknown', status: 0 };
  }
}

/** One card for what the channels themselves report. Their page being unreadable is not our outage, so it
 *  reads "off" rather than red, and only a channel the page names as down or having problems raises it. With Channex not
 *  connected nothing of ours goes through those channels, so the card says that instead of their state (walk W8-28: it
 *  read "All up" beside the Channex card's "Not connected"). */
export async function channelStatus(env: Env): Promise<Check> {
  const card = (c: Omit<Check, 'key' | 'label'>): Check => ({ key: 'channels', label: 'Channel status', ...c });
  if (!channexConfigured(env)) return card({ value: '—', status: 'off', summary: 'Not connected' });
  let states: Map<string, string>;
  try {
    const res = await fetch(CHANNEL_STATUS_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const page = await res.json() as { included?: { type?: string; attributes?: { public_name?: string; status?: string } }[] };
    states = new Map((page.included ?? []).filter(x => x.type === 'status_page_resource' && x.attributes?.public_name)
      .map(x => [x.attributes!.public_name!, String(x.attributes!.status ?? '')]));
  } catch {
    return card({ value: '—', status: 'off', summary: "Channex's status page could not be read", detail: 'Checked again in a few minutes. This does not mean a channel is down.' });
  }
  const watched = WATCHED.filter(([name]) => states.has(name)).map(([name, label]) => ({ label, state: states.get(name)! }));
  if (!watched.length) return card({ value: '—', status: 'off', summary: "Channex's status page no longer lists the channels" });
  const names = (state: string) => watched.filter(w => w.state === state).map(w => w.label).join(', ');
  const why = 'Reported by Channex (status.channex.io). Prices, open dates and reservations for that channel may be late or missing until it clears; there is nothing to fix on our side.';
  if (names('downtime')) return card({ value: 'Down', status: 'critical', summary: `${names('downtime')} down`, detail: why });
  if (names('degraded')) return card({ value: 'Problems', status: 'warning', summary: `${names('degraded')} having problems`, detail: why });
  if (names('maintenance')) return card({ value: 'Maintenance', status: 'ok', summary: `Planned maintenance on ${names('maintenance')}` });
  return card({ value: 'All up', status: 'ok', summary: `${watched.map(w => w.label).join(', ')} working` });
}

/** The live state of every moving part, measured now and never read from a stored status. `db`, `r2` and
 *  `counts` are the portable core (the same shape as the Hookka /admin/health live payload); `checks` are
 *  this system's own integrations, one stat card each. Every check runs on its own: one that cannot be
 *  measured says so and does not hide the rest. `origin` is this site's own address (the Channex callback
 *  is registered against it). Shared by GET /api/system/health and the report the cron worker sends the
 *  Houzs IT Hub. `words` is what the screen faults card says of each error (screenCrashes). */
export async function measureHealth(env: Env, origin: string, words: 'message' | 'type') {
  const guarded = async (key: string, label: string, run: () => Promise<Omit<Check, 'key' | 'label'>>): Promise<Check> => {
    try { return { key, label, ...(await run()) }; }
    catch (e) { return { key, label, value: '—', status: 'critical', summary: 'Could not be checked.', detail: e instanceof Error ? e.message.slice(0, 200) : undefined }; }
  };

  const db = await (async () => {
    const t = Date.now();
    try { await one(env, 'SELECT 1 AS x'); return { ok: true, latency_ms: Date.now() - t }; }
    catch (e) { return { ok: false, latency_ms: Date.now() - t, error: e instanceof Error ? e.message.slice(0, 200) : 'Unknown error' }; }
  })();

  const r2 = await (async () => {
    if (!env.MEDIA) return { bound: false, ok: false, latency_ms: 0 };
    const t = Date.now();
    try { await env.MEDIA.head('__health__'); return { bound: true, ok: true, latency_ms: Date.now() - t }; }
    catch { return { bound: true, ok: false, latency_ms: Date.now() - t }; }
  })();

  const counts = await (async () => {
    // Counted by the states Users and roles shows (src/lib/accountState.ts), so the two screens give the same numbers.
    const people = await all<{ role: string; is_active: number; must_change_password: number; last_login_at: string | null; is_locked: boolean }>(env, `
      SELECT role, is_active, must_change_password, last_login_at, COALESCE(locked_until::timestamptz > now(), false) AS is_locked FROM users`).catch(() => null);
    const u = people ? accountCounts(people.map(p => ({ role: p.role, isActive: !!p.is_active, isLocked: !!p.is_locked, mustChangePassword: !!p.must_change_password, lastLoginAt: p.last_login_at }))) : null;
    // Counted as the History feed lists them (audit-feed.ts), so the tile and the feed give the same number.
    const a = await one<{ d1: number; d7: number; s1: number; last: string | null }>(env, `
      SELECT count(*) FILTER (WHERE a.occurred_at >= ?)::int AS d1, count(*)::int AS d7,
             count(*) FILTER (WHERE a.occurred_at >= ? AND ${SENSITIVE_SQL})::int AS s1,
             (SELECT max(occurred_at) FROM audit_log) AS last
      FROM audit_log a WHERE a.occurred_at >= ? AND ${NOT_A_TWIN}`, ago(DAY), ago(DAY), ago(7 * DAY)).catch(() => null);
    return {
      users_active: u?.active ?? 0, users_invited: u?.invited ?? 0, users_disabled: u?.switchedOff ?? 0, users_locked: u?.locked ?? 0,
      audit_24h: a?.d1 ?? 0, audit_7d: a?.d7 ?? 0, sensitive_24h: a?.s1 ?? 0, last_event_at: a?.last ?? null,
    };
  })();

  const email = guarded('email', 'Email', async () => {
    const configured = !!(env as { MAIL_API_KEY?: string }).MAIL_API_KEY;
    const s = await one<{ sent: number; failed: number; waiting: number; oldest: string | null }>(env, `
      SELECT count(*) FILTER (WHERE state = 'sent' AND sent_at >= ?)::int AS sent,
             count(*) FILTER (WHERE state = 'failed' AND queued_at >= ?)::int AS failed,
             count(*) FILTER (WHERE state = 'queued')::int AS waiting,
             min(queued_at) FILTER (WHERE state = 'queued') AS oldest
      FROM notification_log WHERE channel = 'email'`, ago(7 * DAY), ago(7 * DAY));
    const week = `${s?.sent ?? 0} sent in 7 days`;
    // The bell counts these failures and links here, so they are named even when the key is missing.
    if (!configured) return { value: 'Missing', status: 'off', notSetUp: true, summary: `Mail key not set${(s?.failed ?? 0) > 0 ? ` · ${s!.failed} failed in 7 days` : ''}`, detail: 'Owner statements, invitations and password resets cannot be emailed until a mail key is added.' };
    // A send-only key may not list domains: Resend answers that one 401 restricted_api_key, which still proves the key.
    const key = await askWithKey('https://api.resend.com/domains', { authorization: `Bearer ${(env as { MAIL_API_KEY?: string }).MAIL_API_KEY}` });
    if (key.answer === 'refused' && key.name !== 'restricted_api_key') return { value: 'Refused', status: 'critical', summary: `Mail key refused (${key.status})`, detail: 'Resend no longer accepts the mail key, so owner statements, invitations, password resets and these alerts are not emailed. Replace MAIL_API_KEY in Cloudflare.' };
    if ((s?.failed ?? 0) > 0) return { value: 'Set', status: 'warning', summary: `${s!.failed} failed · ${week}` };
    if (s?.oldest && s.oldest < ago(DAY)) return { value: 'Set', status: 'warning', summary: `${s.waiting} waiting over a day`, detail: 'Emails held overnight are sent by the background jobs.' };
    return { value: 'Set', status: 'ok', summary: (s?.waiting ?? 0) > 0 ? `${week} · ${s!.waiting} waiting` : week };
  });

  // One live question to Channex answers both whether it is reachable and whether it is set to notify us.
  const hooks = channexConfigured(env) ? await (async () => { const t = Date.now(); const r = await channexListWebhooks(env).catch(() => null); return { r, ms: Date.now() - t }; })() : null;
  const integrations = { label: 'Open Integrations', path: '/system/integrations' };

  const channex = guarded('channex', 'Channex', async () => {
    if (!hooks) return { value: '—', status: 'off', notSetUp: true, summary: 'Not connected', detail: 'Prices are not sent to Airbnb, Booking.com and Agoda, and their reservations do not arrive here.' };
    if (!hooks.r?.ok) return { value: 'Down', status: 'critical', summary: hooks.r ? `Refused (${hooks.r.status})` : 'Unreachable', detail: 'Prices, open dates and reservations are not moving until this clears.', link: integrations };
    const units = await one<{ linked: number; total: number }>(env, 'SELECT count(*) FILTER (WHERE channex_property_id IS NOT NULL)::int AS linked, count(*)::int AS total FROM units');
    return { value: `${hooks.ms} ms`, status: 'ok', summary: `${units?.linked ?? 0} of ${plural(units?.total ?? 0, 'unit')} linked`, link: integrations };
  });

  const bookings = guarded('bookings', 'Live updates', async () => {
    if (!hooks) return { value: '—', status: 'off', summary: 'Needs Channex' };
    if (!env.CHANNEX_WEBHOOK_SECRET) return { value: 'Off', status: 'critical', summary: 'Notification secret missing', detail: 'New reservations from the channels will not arrive on their own.', link: integrations };
    if (!hooks.r?.ok) return { value: '—', status: 'warning', summary: 'Channex could not be asked' };
    // vocab-ok: URL path of the live updates address, not shown as words
    const callbackUrl = `${origin}/api/integrations/channex-webhook`;
    const on = (hooks.r.body?.data ?? []).some((w: any) => w.attributes?.callback_url === callbackUrl && w.attributes?.is_active !== false);
    const last = await one<{ at: string | null }>(env, "SELECT max(created_at) AS at FROM reservations WHERE channel IN ('airbnb','booking_com','agoda')");
    return on
      ? { value: 'On', status: 'ok', summary: last?.at ? `Last reservation in ${dayInMalaysia(last.at)}` : 'No reservation received yet' }
      : { value: 'Off', status: 'critical', summary: 'Not registered with Channex', detail: 'New reservations from the channels will not arrive on their own. Turn on live updates from Integrations.', link: integrations };
  });

  const queue = guarded('queue', 'Waiting to send', async () => {
    if (!channexConfigured(env)) return { value: '—', status: 'off', summary: 'Needs Channex' };
    const q = await one<{ queued: number; failed: number; oldest: string | null }>(env, `
      SELECT count(*) FILTER (WHERE status IN ('queued','sending'))::int AS queued,
             count(*) FILTER (WHERE status = 'failed')::int AS failed,
             min(created_at) FILTER (WHERE status IN ('queued','sending')) AS oldest
      FROM channex_outbox`);
    const c = await one<{ ok: number; refused: number }>(env, `
      SELECT count(*) FILTER (WHERE status BETWEEN 200 AND 299)::int AS ok,
             count(*) FILTER (WHERE status NOT BETWEEN 200 AND 299)::int AS refused
      FROM channex_calls WHERE called_at >= ?`, ago(DAY));
    const day = `${c?.ok ?? 0} accepted in 24h${c?.refused ? ` · ${c.refused} retried` : ''}`;
    if ((q?.failed ?? 0) > 0) return { value: String(q!.failed), status: 'critical', summary: 'Not sent after refusals', detail: 'Those prices or dates are not on the channels. Use Send everything again on Integrations.', link: integrations };
    if (q?.oldest && q.oldest < ago(10 * MIN)) return { value: String(q.queued), status: 'warning', summary: 'Waiting over 10 minutes', detail: 'They go out on the next save, or by themselves once the background jobs are running.', link: integrations };
    return { value: String(q?.queued ?? 0), status: 'ok', summary: `waiting · ${day}`, link: integrations };
  });

  const whatsapp = guarded('whatsapp', 'WhatsApp', async () => {
    const { WHATSAPP_TOKEN: token, WHATSAPP_PHONE_ID: phoneId } = env as { WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_ID?: string };
    if (!token || !phoneId) return { value: '—', status: 'off', notSetUp: true, summary: 'Not set up', detail: 'WhatsApp messages to direct guests wait to send until the WhatsApp Business keys are added.', link: integrations };
    const key = await askWithKey(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?fields=display_phone_number`, { authorization: `Bearer ${token}` });
    if (key.answer === 'refused') return { value: 'Refused', status: 'critical', summary: `Key refused by Meta (${key.status})`, detail: 'WhatsApp messages to guests are not going out. Replace WHATSAPP_TOKEN (or check WHATSAPP_PHONE_ID) in Cloudflare.', link: integrations };
    if (key.answer === 'unknown') return { value: '—', status: 'warning', summary: key.status ? `Meta answered ${key.status}` : 'Meta could not be reached', detail: 'Checked again in a few minutes.' };
    return { value: 'Working', status: 'ok', summary: 'Key accepted by Meta' };
  });

  const hostplatform = guarded('hostplatform', 'HostPlatform', async () => {
    if (!hostplatformConfigured(env)) return { value: '—', status: 'off', notSetUp: true, summary: 'Not set up', detail: 'Reservations are not pulled from HostPlatform until its keys are added.', link: integrations };
    const r = await hostplatformProperties(env).catch(() => null);
    if (r?.ok) return { value: 'Working', status: 'ok', summary: `Key accepted · ${plural(r.body!.length, 'building')}` };
    if (r && keyAnswer(r.status) === 'refused') return { value: 'Refused', status: 'critical', summary: `Key refused (${r.status})`, detail: 'Reservations are not being pulled from HostPlatform. Replace HOSTPLATFORM_ACCESS_TOKEN in Cloudflare.', link: integrations };
    return { value: '—', status: 'warning', summary: r?.status ? `HostPlatform answered ${r.status}` : 'HostPlatform could not be reached', detail: 'Checked again in a few minutes.' };
  });

  // The background worker leaves no record of running, so it is judged by the work it should have done: a job past
  // due for an hour that the sweep marks, and that nobody has touched in that hour (one picked up again after being
  // marked is Assigned until the next sweep, which is not a fault).
  const jobs = guarded('jobs', 'Background jobs', async () => {
    const hourAgo = ago(HOUR);
    const other = await one<{ n: number }>(env, `SELECT count(*)::int AS n FROM tasks WHERE ${OVERDUE_TASKS_SQL}
      AND state IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND updated_at < ?`, hourAgo, mytDayOf(hourAgo), JSON.stringify(SWEEP_MARKS_STATES), hourAgo);
    const unreadable = await one<{ n: number }>(env, `SELECT count(*)::int AS n FROM tasks WHERE ${UNREADABLE_DUE_TASKS_SQL}`);
    // A cleaning job falls due by the one overdue rule (src/lib/cleanOverdue.ts); an hour past it, the sweep should have marked it.
    const cleans = (await overdueCleans(env, Date.now() - HOUR)).filter(t => SWEEP_MARKS_STATES.includes(t.state) && t.updated_at < hourAgo).length;
    const tasks = { n: (other?.n ?? 0) + cleans };
    const mail = await one<{ n: number }>(env, "SELECT count(*)::int AS n FROM notification_log WHERE state = 'queued' AND channel <> 'in_app' AND queued_at < ?", ago(DAY));
    const left = [
      (tasks?.n ?? 0) > 0 ? `${plural(tasks!.n, 'job')} past due and not marked overdue` : '',
      (unreadable?.n ?? 0) > 0 ? `${plural(unreadable!.n, 'job')} with a due date the sweep cannot read` : '',
      (mail?.n ?? 0) > 0 ? `${plural(mail!.n, 'message')} held for more than a day` : '',
    ].filter(Boolean);
    return left.length
      ? { value: 'Stalled', status: 'warning', summary: left[0], detail: `${left.join('; ')}. These are done by a scheduled worker that has to be switched on separately.` }
      : { value: 'Running', status: 'ok', summary: 'Nothing waiting on them' };
  });

  const { recent, lastDay, lastWeek } = await failures(env);
  const unitName = new Map((await all<{ id: string; label: string }>(env, `
    SELECT u.id, p.name || ' ' || COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS label FROM units u JOIN properties p ON p.id = u.property_id`).catch(() => [])).map(u => [u.id, u.label]));
  const problems = recent.map(r => {
    let error = '', noticeKind = '';
    try {
      const recorded = JSON.parse(r.after_state ?? '{}');
      error = String(recorded?.error ?? '');
      noticeKind = String(recorded?.kind ?? '');
    } catch { /* not JSON */ }
    // Channex reports a refusal as JSON; keep its own sentence rather than the wrapper.
    try { const e = JSON.parse(error)?.errors; const first = Object.values(e?.details ?? {})[0]; error = String((Array.isArray(first) ? first[0] : first) ?? e?.title ?? error); } catch { /* plain text */ }
    return { at: r.occurred_at, what: describeFailure(r.action, r.entity_id, noticeKind), where: r.entity_table === 'units' ? unitName.get(r.entity_id) ?? null : null, error: error.slice(0, 160) || null };
  });
  const errors: Check = { key: 'problems', label: 'Problems 24h', value: String(lastDay), status: lastDay > 0 ? 'warning' : 'ok', summary: `${lastWeek} in 7 days` };

  const checks = [...await Promise.all([email, channex, bookings, queue, whatsapp, hostplatform, jobs, channelStatus(env), guarded('screens', 'Screen crashes (24 h)', () => screenCrashes(env, words)),
    guarded('emails_24h', 'Emails (24 h)', () => emails24h(env)), databaseSize(env)]), errors];
  const ok = db.ok && !(r2.bound && !r2.ok) && !checks.some(c => c.status === 'critical');
  return { ok, time: nowIso(), db, r2, counts, checks, problems };
}
