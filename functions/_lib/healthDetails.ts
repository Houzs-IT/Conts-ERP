import { type Env, all, run, transaction } from './db';
import { channexConfigured } from './channex';
import { scmEngineConfigured, signEngineStatement } from './scmEngine';
import { engineFetch } from './engineFetch';
import { UPGRADE_HEADER } from '../../engine/backend/src/conts/system-upgrade/door';
import { type Check, type Status, SCHEDULED_JOB_NAMES, describeFailure, type measureHealth } from './systemHealth';
import { cleanMessage } from '../../src/lib/errorText';
import { ROLE_LABEL } from '../../src/lib/vocabulary';

// The lists behind the health report, for IT Support (IT Hub docs/system-api.md, POST /health/details). Sent after the
// report, every 5 minutes, and never in its way: whatever goes wrong here, the report and the alarms have already gone.
// Nothing here may name a person or hold an address, a phone number or an amount, and a figure that was not read is
// "not_measured", never ok.

type Report = Awaited<ReturnType<typeof measureHealth>>;
type DetailStatus = Status | 'not_measured';
type Row = Record<string, string | number | boolean | null>;
export interface DetailSection { status: DetailStatus; summary: string; read_at: string | null; total: number; rows: Row[] }

const SLOW_MS = 1_500;
const READ_LIMIT = '2s';
const ENGINE_WAIT_MS = 10_000;
const SEND_WAIT_MS = 10_000;
const ROWS_MAX = 100;
const ITEMS_MAX = 300;
const DAY = 86_400_000;
const SIGN_INS_ACCOUNT = 10;
const SIGN_INS_ADDRESS = 30;

const RANKS: Record<DetailStatus, number> = { off: 0, ok: 1, not_measured: 2, warning: 3, critical: 4 };
const worst = (statuses: DetailStatus[]): DetailStatus => statuses.reduce((a, b) => (RANKS[b] > RANKS[a] ? b : a), 'off');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const unread = (why: string): DetailSection => ({ status: 'not_measured', summary: why, read_at: null, total: 0, rows: [] });
const worstFirst = <T extends { status: DetailStatus }>(rows: T[]): T[] => [...rows].sort((a, b) => RANKS[b.status] - RANKS[a.status]);

/** A reason without what it may quote: email addresses, query strings, anything in quotation marks, the value
 *  the database names after a column, amounts and long numbers. */
export const plainReason = (text: string | null | undefined): string => cleanMessage(text ?? '')
  .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '[...]')
  .replace(/=\s*\([^)]*\)/g, '=[...]')
  .replace(/\b(?:RM|MYR)\s?\d[\d,.]*/gi, '[amount]')
  .replace(/(?<![\w-])\+?\d(?:[ -]?\d){6,}(?![\w-])/g, '[number]')
  .slice(0, 200);

/** The words of a screen error only when the browser or the code wrote them. Any other message can hold a name, so only
 *  its type is passed on, as in the report itself (screenCrashes). */
const CODE_WORDS = /^(?:[A-Za-z]*(?:Error|Exception): )?(?:Cannot read propert|Cannot access|Cannot set propert|Can't find variable|undefined is not|null is not|Failed to fetch|Load failed|NetworkError|Importing a module script failed|error loading dynamically imported module|Failed to load module script|Maximum call stack|Minified React error|Objects are not valid as a React child|Rendered (?:more|fewer) hooks|ResizeObserver loop|The user aborted|signal is aborted|[\w$.]+ is not (?:a function|defined|iterable|an object|a constructor))/;
export function errorWords(message: string): string {
  if (CODE_WORDS.test(message)) return plainReason(message);
  return /^[A-Za-z]*(?:Error|Exception)(?=:|$)/.exec(message)?.[0] ?? 'The words are kept in the system: they can hold a name';
}

export const shortAddress = (ip: string): string =>
  ip.includes(':') ? `${ip.split(':').slice(0, 3).join(':')}:*` : ip.replace(/\.\d+$/, '.*');

// --- the supply chain engine ---

export interface EngineHealth {
  data: { ok: boolean; ms: number | null };
  files: { ok: boolean; ms: number | null };
  ai_key: boolean;
  signed_sessions: boolean;
  errors: { total: number; rows: { message: string; route: string; count: number; people: number; last_at: string }[] } | null;
  stock: { at: string; total: number; items: { kind: string; number: string }[] } | null;
}
type EngineAnswer = { state: 'off' } | { state: 'silent'; closed?: boolean } | { state: 'read'; health: EngineHealth };

export async function askEngine(env: Env): Promise<EngineAnswer> {
  if (!scmEngineConfigured(env)) return { state: 'off' };
  try {
    const statement = await signEngineStatement(env.SCM_ENGINE_SSO_SECRET!, { aud: 'health', exp: Date.now() + 45_000 });
    const res = await engineFetch(`${env.SCM_ENGINE_API!.replace(/\/+$/, '')}/api/conts-health`, {
      headers: { 'x-conts-health': statement }, signal: AbortSignal.timeout(ENGINE_WAIT_MS),
    });
    // Closed for maintenance is not a fault (docs/MAINTENANCE-SWITCH.md): right after an opening it can still answer so.
    if (res.headers.has(UPGRADE_HEADER)) return { state: 'silent', closed: true };
    if (!res.ok) throw new Error(`status ${res.status}`);
    return { state: 'read', health: await res.json() as EngineHealth };
  } catch (e) {
    console.error('Health details: the supply chain engine was not read', e instanceof Error ? e.message : e);
    return { state: 'silent' };
  }
}

// --- the sections ---

export interface JobFailure { job: string; n: number; day: number; last_at: string; error: string | null }

/** Only a failed run is written down, so a job without one is never shown as good. */
export function jobsSection(check: Check | undefined, failed: JobFailure[] | null, readAt: string): DetailSection {
  const rows = worstFirst([
    { name: 'Work waiting on the jobs', status: checkStatus(check), note: [check?.summary, check?.detail].filter(Boolean).join('. '), last_at: null, last_good_at: null },
    ...(failed ?? []).map(f => ({
      name: SCHEDULED_JOB_NAMES[f.job] ?? f.job, status: (f.day > 0 ? 'warning' : 'not_measured') as DetailStatus,
      note: [`Failed ${plural(f.n, 'time')} in 7 days, ${f.day || 'none'} in the last day`, plainReason(f.error)].filter(Boolean).join('. '),
      last_at: f.last_at, last_good_at: null,
    })),
    { name: 'All other jobs', status: 'not_measured' as DetailStatus, note: failed ? 'No failure written down in 7 days. The system writes down failures only, so a good run cannot be shown' : 'The failures could not be read', last_at: null, last_good_at: null },
  ]);
  const today = (failed ?? []).filter(f => f.day > 0).length;
  const waiting = RANKS[checkStatus(check)] >= RANKS.warning;
  return {
    status: worst(rows.map(r => r.status)), read_at: readAt, total: rows.length, rows,
    summary: today ? `${plural(today, 'job')} failed in the last day` : waiting ? check!.summary : 'Only failures are written down; none in the last day',
  };
}

function checkStatus(check: Check | undefined): DetailStatus {
  if (!check || /^could not be (checked|read)|could not be read$|no longer lists/i.test(check.summary)) return 'not_measured';
  return check.status;
}

export interface MessageCount { channel: string; failed: number; older: number; waiting: number; oldest: string | null; last_sent: string | null }
export interface QueueCount { failed: number; waiting: number; oldest: string | null; last_sent: string | null }

const CHANNELS: Record<string, string> = { email: 'Emails', whatsapp: 'WhatsApp messages', push: 'Phone alerts', in_app: 'Notices in the system' };
const minutesSince = (at: string | null, now: number) => (at ? Math.max(0, Math.round((now - Date.parse(at)) / 60_000)) : null);

export function transfersSection(report: Report, messages: MessageCount[] | null, queue: QueueCount | null | 'off', engine: EngineAnswer, now: number): DetailSection {
  const check = (key: string) => report.checks.find(c => c.key === key);
  const blank = { open: null, waiting: null, oldest_waiting_min: null, failed: null, refused: null, older: null, last_good_at: null, can_close: false };
  const rows: (Row & { status: DetailStatus })[] = [];

  for (const channel of Object.keys(CHANNELS)) {
    const m = messages?.find(x => x.channel === channel);
    const main = channel === 'email' || channel === 'whatsapp';
    if (!main && !m?.failed) continue;
    const own = check(channel);
    const base = { ...blank, key: channel, label: CHANNELS[channel], handled_by: 'Finance' };
    if (!messages) { rows.push({ ...base, status: 'not_measured', note: 'Could not be read' }); continue; }
    const failed = m?.failed ?? 0;
    const status = worst([main ? checkStatus(own) : 'ok', failed ? 'warning' : 'off']);
    rows.push({
      ...base, status, open: failed, failed, waiting: m?.waiting ?? 0, older: m?.older ?? 0,
      oldest_waiting_min: minutesSince(m?.oldest ?? null, now), last_good_at: m?.last_sent ?? null,
      note: [main && own && own.status !== 'ok' ? own.summary : '', failed ? 'Failed in the last 7 days. Finance sees them on the bell' : ''].filter(Boolean).join('. '),
    });
  }

  const channex = check('queue');
  const prices = { ...blank, key: 'channex', label: 'Prices and open dates for the channels', handled_by: 'Management' };
  if (queue === 'off') rows.push({ ...prices, status: 'off', note: 'Channex is not connected' });
  else if (!queue) rows.push({ ...prices, status: 'not_measured', note: 'Could not be read' });
  else rows.push({
    ...prices, status: checkStatus(channex), open: queue.failed, failed: queue.failed, waiting: queue.waiting,
    oldest_waiting_min: minutesSince(queue.oldest, now), last_good_at: queue.last_sent,
    note: RANKS[checkStatus(channex)] >= RANKS.warning ? [channex!.summary, channex!.detail].filter(Boolean).join('. ') : '',
  });

  const stock = { ...blank, key: 'stock_check', label: 'Supply chain documents without their stock movement', handled_by: 'Warehouse' };
  if (engine.state === 'off') rows.push({ ...stock, status: 'off', note: 'The supply chain is not set up here' });
  else if (engine.state === 'silent') rows.push({ ...stock, status: 'not_measured', note: 'The supply chain server did not answer' });
  else if (!engine.health.stock) rows.push({ ...stock, status: 'not_measured', note: 'Read once a night; no result in the last 7 days' });
  else {
    const { at, total } = engine.health.stock;
    const old = now - Date.parse(at) > 2 * DAY;
    rows.push({
      ...stock, status: total ? 'warning' : old ? 'not_measured' : 'ok', open: total, failed: total, last_good_at: total ? null : at,
      note: total ? 'These should have moved stock and did not. Read once a night' : old ? 'The last two nights were not read' : 'Read once a night',
    });
  }

  const wrong = rows.filter(r => RANKS[r.status] >= RANKS.not_measured).length;
  return {
    status: worst(rows.map(r => r.status)), read_at: new Date(now).toISOString(), total: rows.length, rows: worstFirst(rows),
    summary: wrong ? `${wrong} of ${plural(rows.length, 'transfer')} to look at` : 'Nothing is stuck',
  };
}

export interface FailedItem { transfer: string; what: string; reason: string | null; at: string | null }

const spaced = (key: string) => { const s = key.replace(/[._]/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

export function itemsSection(failed: FailedItem[] | null, engine: EngineAnswer, transfers: DetailSection, readAt: string): DetailSection {
  if (!failed) return unread('The failed messages could not be read');
  const stock = engine.state === 'read' ? engine.health.stock : null;
  const rows = [
    ...failed.map(f => ({ transfer: f.transfer, what: spaced(f.what), status: 'Failed', reason: plainReason(f.reason) || 'No reason was given', at: f.at })),
    ...(stock?.items ?? []).map(i => ({ transfer: 'stock_check', what: `${i.kind} ${i.number}`, status: 'No stock movement', reason: 'Posted, but no stock moved', at: stock!.at })),
  ];
  const open = transfers.rows.reduce((n, r) => n + (Number(r.open) || 0), 0);
  return { status: open ? 'warning' : 'ok', summary: open ? `${open} not sent or not moved` : 'Nothing to list', read_at: readAt, total: Math.max(open, rows.length), rows };
}

export interface ScreenError { kind: string; at: string; n: number; people: number; message: string; status: number | null; last_at: string; total: number }

const KINDS: [kind: string, label: string][] = [['crash', 'Screen stopped'], ['unhandled', 'Error on a screen'], ['5xx', 'Request failed'], ['timeout', 'No answer in time'], ['slow', 'Slow answer'], ['retried', 'Worked on the second try']];
const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS);
const KIND_ORDER = KINDS.map(([kind]) => kind);

/** The engine's own screens write what kind of fault it was in front of the message (engine errorReporter.ts). */
function engineError(r: { message: string; route: string }): { kind: string; words: string } {
  const marked = /^\[(slow|api|rbac) ([^\]]+)\] ((?:GET|POST|PUT|PATCH|DELETE) \S+)$/.exec(r.message);
  if (!marked) return { kind: 'unhandled', words: errorWords(r.message) };
  const [, mark, detail, request] = marked;
  return { kind: mark === 'slow' ? 'slow' : mark === 'api' ? '5xx' : 'refused', words: `${request}, ${mark === 'slow' ? `over ${detail.replace('+', '')}` : `status ${detail}`}` };
}

const hideIds = (path: string) => path.replace(/\/[^\s/]*\d[^\s/]*/g, '/:id');

export interface WorkFailure { action: string; n: number; last_at: string; error: string | null }

export function errorsSection(check: Check | undefined, own: ScreenError[] | null, work: WorkFailure[] | null, engine: EngineAnswer, readAt: string): DetailSection {
  const theirs = engine.state === 'read' ? engine.health.errors : null;
  if (!own && !theirs) return unread('The errors could not be read');
  const rows = [
    // What failed while the system did its own work (a price refused by a channel, an import that could not be undone).
    ...(work ?? []).map(w => ({ rank: 0, kind: 'Work that failed', place: describeFailure(w.action, ''), message: plainReason(w.error), count: w.n, people: null, last_at: w.last_at })),
    ...(own ?? []).map(e => ({
      rank: KIND_ORDER.indexOf(e.kind), kind: KIND_LABEL[e.kind] ?? e.kind, place: e.at,
      message: e.kind === 'crash' || e.kind === 'unhandled' ? errorWords(e.message) : e.status ? `Status ${e.status}` : '',
      count: e.n, people: e.people, last_at: e.last_at,
    })),
    ...(theirs?.rows ?? []).map(r => {
      const { kind, words } = engineError(r);
      return {
        rank: kind === 'refused' ? KIND_ORDER.length : KIND_ORDER.indexOf(kind), kind: kind === 'refused' ? 'Not allowed' : KIND_LABEL[kind],
        place: `Supply chain ${hideIds(r.route) || 'unknown screen'}`, message: hideIds(words), count: r.count, people: r.people, last_at: r.last_at,
      };
    }),
  ].sort((a, b) => a.rank - b.rank || b.count - a.count);
  const total = (own?.[0]?.total ?? 0) + (theirs?.total ?? 0) + (work?.length ?? 0);
  const engineFaults = rows.some(r => r.place.startsWith('Supply chain') && r.kind === 'Error on a screen');
  const missing = !own || !work ? 'Not everything was read' : engine.state !== 'off' && !theirs ? 'The supply chain screens were not read' : '';
  return {
    status: worst([checkStatus(check), engineFaults || work?.length ? 'warning' : 'ok', missing ? 'not_measured' : 'off']),
    summary: [total ? `${plural(total, 'kind')} of error in 24 hours` : 'No error in 24 hours', missing].filter(Boolean).join('. '),
    read_at: readAt, total, rows: rows.slice(0, ROWS_MAX).map(({ rank: _rank, ...row }) => row),
  };
}

/** What Postgres says of itself. `hidden`: connections of another account, whose questions it does not show us. */
export interface ServerNow { used: number; most: number; long: number; hidden: number; kept_at: string | null; failed_at: string | null }

const CONNECTIONS_WARNING = 0.8;

export function databaseSection(report: Report, engine: EngineAnswer, server: ServerNow | null, readAt: string): DetailSection {
  const size = report.checks.find(c => c.key === 'db_size');
  const e = engine.state === 'read' ? engine.health : null;
  const slow = (ms: number) => (ms >= SLOW_MS ? 'warning' : 'ok') as DetailStatus;
  const answered = (name: string, ok: boolean, ms: number | null) =>
    ({ name, status: ok ? slow(ms ?? 0) : 'critical' as DetailStatus, value: ok ? `${ms} ms` : 'No answer', note: '', read_at: readAt });
  const notRead = (name: string, note: string) => ({ name, status: 'not_measured' as DetailStatus, value: '', note, read_at: null });
  const rows = worstFirst([
    answered('Answer time', report.db.ok, report.db.latency_ms),
    { name: 'Size', status: checkStatus(size), value: checkStatus(size) === 'not_measured' ? '' : size!.value, note: 'No limit has been agreed', read_at: readAt },
    report.r2.bound ? answered('Photos and files', report.r2.ok, report.r2.latency_ms) : { ...notRead('Photos and files', 'Not set up'), status: 'off' as DetailStatus },
    ...(engine.state === 'off' ? [] : e
      ? [answered('Supply chain data', e.data.ok, e.data.ms), answered('Supply chain photos', e.files.ok, e.files.ms)]
      : [notRead('Supply chain data', 'The supply chain server did not answer')]),
    ...(server ? [
      { name: 'Connections in use', status: (server.used >= server.most * CONNECTIONS_WARNING ? 'warning' : 'ok') as DetailStatus, value: `${server.used} of ${server.most}`, note: 'A warning from 80%', read_at: readAt },
      { name: 'Questions open over 30 seconds', status: (server.long ? 'warning' : 'ok') as DetailStatus, value: String(server.long), note: server.hidden ? `${plural(server.hidden, 'connection')} could not be looked into, so there may be more` : '', read_at: readAt },
    ] : [notRead('Connections and long questions', 'Could not be read')]),
    notRead('Memory', 'The Conts ERP does not read this. It is on the Supabase page of the database'),
  ]);
  const wrong = rows.find(r => RANKS[r.status] >= RANKS.warning);
  return {
    status: worst(rows.map(r => r.status)), read_at: readAt, total: rows.length, rows,
    summary: wrong ? `${wrong.name}: ${wrong.value}` : `Answering in ${report.db.latency_ms} ms. Memory is not read`,
  };
}

const SERVICES: [key: string, label: string][] = [['email', 'Email sending'], ['channex', 'Channex'], ['bookings', 'New reservations from Channex'], ['channels', 'Airbnb, Booking.com and Agoda, as Channex reports them'], ['whatsapp', 'WhatsApp'], ['hostplatform', 'HostPlatform']];

export function servicesSection(env: Env, report: Report, engine: EngineAnswer, readAt: string): DetailSection {
  const e = engine.state === 'read' ? engine.health : null;
  const set = (name: string, on: boolean, note: string) => ({ name, status: (on ? 'ok' : 'off') as DetailStatus, value: on ? 'Set' : 'Not set', note: on ? 'The key is there. Whether the service accepts it is not tested' : note, last_at: null });
  const rows = worstFirst([
    ...SERVICES.flatMap(([key, name]) => {
      const c = report.checks.find(x => x.key === key);
      return c ? [{ name, status: checkStatus(c), value: c.value === '—' ? '' : c.value, note: [c.summary, c.detail].filter(Boolean).join('. '), last_at: RANKS[checkStatus(c)] === RANKS.ok ? readAt : null }] : [];
    }),
    set('AI drafts for review replies', !!env.ANTHROPIC_API_KEY, 'Draft reply does not work until the key is added'),
    ...(engine.state === 'off' ? [] : [engine.state === 'silent' && engine.closed
      ? { name: 'Supply chain server', status: 'not_measured' as DetailStatus, value: 'Under maintenance', note: 'Read again after it opens', last_at: null }
      : { name: 'Supply chain server', status: (e ? 'ok' : 'critical') as DetailStatus, value: e ? 'Answering' : 'No answer', note: e ? '' : 'Supply chain screens may not open', last_at: e ? readAt : null }]),
    ...(e ? [
      set('AI reading in the supply chain', e.ai_key, 'Scanning a document does not work until the key is added'),
      { name: 'Supply chain sign-in passes', status: (e.signed_sessions ? 'ok' : 'warning') as DetailStatus, value: e.signed_sessions ? 'Set' : 'Not set', note: e.signed_sessions ? '' : 'Every request is checked in the database, so the supply chain screens are slower', last_at: null },
      { name: 'Mail Center emails', status: 'not_measured' as DetailStatus, value: '', note: 'Failed emails of Mail Center are tried again by themselves and are not counted here', last_at: null },
    ] : []),
  ]);
  const wrong = rows.filter(r => RANKS[r.status] >= RANKS.warning);
  return {
    status: worst(rows.map(r => r.status)), read_at: readAt, total: rows.length, rows,
    summary: wrong.length ? `${wrong[0].name}: ${wrong[0].value || 'to look at'}${wrong.length > 1 ? `, and ${wrong.length - 1} more` : ''}` : 'No outside service is failing',
  };
}

export interface SignInCount { kind: 'account' | 'address'; who: string | null; n: number; last_at: string; failed: number; locked: number }

export function signInsSection(found: SignInCount[] | null, readAt: string): DetailSection {
  if (!found) return unread('The failed sign-ins could not be read');
  const rows = found.map(f => ({
    who: f.kind === 'address' ? shortAddress(f.who ?? '') || 'Unknown address' : f.who ? `${ROLE_LABEL[f.who] ?? 'Staff'} account` : 'Unknown account',
    kind: f.kind === 'address' ? 'Internet address' : 'Account', count: f.n, last_at: f.last_at,
  }));
  const many = found.some(f => f.n >= (f.kind === 'address' ? SIGN_INS_ADDRESS : SIGN_INS_ACCOUNT));
  const { failed = 0, locked = 0 } = found[0] ?? {};
  return {
    status: many ? 'warning' : 'ok', read_at: readAt, total: rows.length, rows,
    summary: failed ? `${plural(failed, 'failed sign-in')} in 24 hours, ${locked} stopped for too many tries. Who it was is in History in The Conts ERP` : 'No failed sign-in in 24 hours',
  };
}

const COPY_LATE = 60 * 60_000;

/** Supabase's own copy is real, and it is gone if the Supabase account is: it never stands in for the nightly one. */
export function backupsSection(server: ServerNow | null, readAt: string): DetailSection {
  const failing = !!server?.failed_at && (!server.kept_at || server.failed_at > server.kept_at);
  const late = !!server?.kept_at && Date.parse(readAt) - Date.parse(server.kept_at) > COPY_LATE;
  const status: DetailStatus = failing || late ? 'warning' : server?.kept_at ? 'ok' : 'not_measured';
  const note = failing ? 'The last try to keep the changes failed' : late ? 'No change was kept for over an hour'
    : server?.kept_at ? 'Changes are kept as they happen, inside Supabase. How many days it goes back is not measured here' : 'Could not be read';
  return {
    status: worst([status, 'not_measured']), read_at: readAt, total: 2,
    summary: status === 'warning' ? `Supabase's own running copy: ${note}` : 'The nightly copy runs on GitHub. IT Support reads its result itself: see Backup: The Conts, under IT Support',
    rows: [
      { name: 'Nightly copy of the database', status: 'not_measured', note: 'Read by IT Support itself: see Backup: The Conts, under IT Support', last_at: null },
      { name: "Supabase's own running copy", status, note, last_at: server?.kept_at ?? null },
    ],
  };
}

// --- the reads: short, limited in time, and none at all while the database is slow ---

async function limited<T>(env: Env, what: string, read: (tx: Env) => Promise<T>): Promise<T | null> {
  try {
    return await transaction(env, async tx => {
      await run(tx, `SET LOCAL statement_timeout = '${READ_LIMIT}'`);
      return read(tx);
    });
  } catch (e) {
    console.error(`Health details: ${what} not read`, e instanceof Error ? e.message : e);
    return null;
  }
}

// Without the right to read other accounts, Postgres leaves the kind and the state of their connections empty: they still count.
const readServer = async (env: Env): Promise<ServerNow | null> => {
  const [row] = await all<Omit<ServerNow, 'kept_at' | 'failed_at'> & { kept_at: string | Date | null; failed_at: string | Date | null }>(env, `
    SELECT count(*)::int AS used, current_setting('max_connections')::int AS most,
           (count(*) FILTER (WHERE state <> 'idle' AND xact_start < now() - interval '30 seconds'))::int AS long,
           (count(*) FILTER (WHERE state IS NULL))::int AS hidden,
           (SELECT last_archived_time FROM pg_stat_archiver) AS kept_at, (SELECT last_failed_time FROM pg_stat_archiver) AS failed_at
    FROM pg_stat_activity WHERE datid IS NOT NULL AND (backend_type = 'client backend' OR backend_type IS NULL)`);
  const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);
  return row ? { ...row, kept_at: iso(row.kept_at), failed_at: iso(row.failed_at) } : null;
};

const readJobFailures = (env: Env, now: number) => all<JobFailure>(env, `
  SELECT entity_id AS job, count(*)::int AS n, (count(*) FILTER (WHERE occurred_at >= ?))::int AS day, max(occurred_at) AS last_at,
         (array_agg(after_state ORDER BY occurred_at DESC))[1]::jsonb ->> 'error' AS error
  FROM audit_log WHERE action = 'cron.failed' AND occurred_at >= ? GROUP BY entity_id ORDER BY max(occurred_at) DESC LIMIT 50`,
  new Date(now - DAY).toISOString(), new Date(now - 7 * DAY).toISOString());

/** Jobs and messages have lists of their own, and a wrong password is a person's slip (as in `failures`). */
const readWorkFailures = (env: Env, now: number) => all<WorkFailure>(env, `
  SELECT action, count(*)::int AS n, max(occurred_at) AS last_at, (array_agg(after_state ORDER BY occurred_at DESC))[1]::jsonb ->> 'error' AS error
  FROM audit_log WHERE action LIKE '%fail%' AND action NOT IN ('auth.sign_in_failed', 'cron.failed', 'notification.failed') AND occurred_at >= ?
  GROUP BY action ORDER BY n DESC LIMIT 30`, new Date(now - DAY).toISOString());

const readMessages = async (env: Env, now: number) => {
  const week = new Date(now - 7 * DAY).toISOString();
  return {
    counts: await all<MessageCount>(env, `
      SELECT channel, (count(*) FILTER (WHERE state = 'failed' AND queued_at >= ?))::int AS failed,
             (count(*) FILTER (WHERE state = 'failed' AND queued_at < ?))::int AS older,
             (count(*) FILTER (WHERE state = 'queued'))::int AS waiting,
             min(queued_at) FILTER (WHERE state = 'queued') AS oldest, max(sent_at) FILTER (WHERE state = 'sent') AS last_sent
      FROM notification_log GROUP BY channel`, week, week),
    items: await all<FailedItem>(env, `
      SELECT channel AS transfer, template AS what, error AS reason, queued_at AS at FROM notification_log
      WHERE state = 'failed' AND queued_at >= ? ORDER BY queued_at DESC LIMIT ${ITEMS_MAX}`, week),
  };
};

const readQueue = async (env: Env) => ({
  counts: (await all<QueueCount>(env, `
    SELECT (count(*) FILTER (WHERE status = 'failed'))::int AS failed, (count(*) FILTER (WHERE status IN ('queued', 'sending')))::int AS waiting,
           min(created_at) FILTER (WHERE status IN ('queued', 'sending')) AS oldest,
           (SELECT max(called_at) FROM channex_calls WHERE status BETWEEN 200 AND 299) AS last_sent
    FROM channex_outbox`))[0],
  items: await all<FailedItem>(env, `
    SELECT 'channex' AS transfer, CASE kind WHEN 'availability' THEN 'Open dates' ELSE 'Prices and stay rules' END AS what, last_error AS reason, created_at AS at
    FROM channex_outbox WHERE status = 'failed' ORDER BY created_at DESC LIMIT 100`),
});

const readErrors = (env: Env, now: number) => all<ScreenError>(env, `
  SELECT kind, at, n, people, message, status, last_at, (count(*) OVER ())::int AS total FROM (
    SELECT kind, at, sum(count)::int AS n, count(DISTINCT user_label)::int AS people, max(happened_at) AS last_at,
           (array_agg(message ORDER BY happened_at DESC, id DESC))[1] AS message, (array_agg(status ORDER BY happened_at DESC, id DESC))[1] AS status
    FROM (SELECT id, kind, CASE WHEN kind IN ('crash', 'unhandled') OR api IS NULL THEN page ELSE api END AS at, message, status, user_label, happened_at, count
          FROM client_errors WHERE happened_at >= ?) e
    GROUP BY kind, at) g
  ORDER BY CASE kind WHEN 'crash' THEN 0 WHEN 'unhandled' THEN 1 WHEN '5xx' THEN 2 WHEN 'timeout' THEN 3 WHEN 'slow' THEN 4 ELSE 5 END, n DESC LIMIT ${ROWS_MAX}`,
  new Date(now - DAY).toISOString());

const readSignIns = (env: Env, now: number) => all<SignInCount>(env, `
  WITH f AS (SELECT l.user_id, l.ip, l.at, l.result, u.role FROM login_events l LEFT JOIN users u ON u.id = l.user_id WHERE l.at >= ? AND l.result <> 'success'),
  t AS (SELECT count(*)::int AS failed, (count(*) FILTER (WHERE result = 'locked'))::int AS locked FROM f)
  SELECT g.*, t.failed, t.locked FROM (
    (SELECT 'account' AS kind, max(role) AS who, count(*)::int AS n, max(at) AS last_at FROM f GROUP BY user_id ORDER BY n DESC LIMIT 20)
    UNION ALL
    (SELECT 'address', ip, count(*)::int, max(at) FROM f WHERE ip IS NOT NULL GROUP BY ip ORDER BY 3 DESC LIMIT 20)) g, t
  ORDER BY g.kind, g.n DESC`, new Date(now - DAY).toISOString());

export async function buildHealthDetails(env: Env, report: Report, now = Date.now()): Promise<{ time: string; sections: Record<string, DetailSection> }> {
  const readAt = new Date(now).toISOString();
  const calm = report.db.ok && report.db.latency_ms < SLOW_MS;
  const read = <T>(what: string, work: (tx: Env) => Promise<T>) => (calm ? limited(env, what, work) : Promise.resolve(null));
  const asking = askEngine(env);
  const failedJobs = await read('failed jobs', tx => readJobFailures(tx, now));
  const messages = await read('messages', tx => readMessages(tx, now));
  const queue = channexConfigured(env) ? await read('Channex sending', readQueue) : 'off';
  const errors = await read('screen errors', tx => readErrors(tx, now));
  const work = await read('work that failed', tx => readWorkFailures(tx, now));
  const signIns = await read('sign-ins', tx => readSignIns(tx, now));
  const server = await read('the database server', readServer);
  const engine = await asking;
  const check = (key: string) => report.checks.find(c => c.key === key);
  const transfers = transfersSection(report, messages?.counts ?? null, queue === 'off' ? 'off' : queue?.counts ?? null, engine, now);
  return {
    time: readAt,
    sections: {
      jobs: jobsSection(check('jobs'), failedJobs, readAt),
      transfers,
      transfer_items: itemsSection(messages && [...messages.items, ...(queue === 'off' ? [] : queue?.items ?? [])], engine, transfers, readAt),
      errors: errorsSection(check('screens'), errors, work, engine, readAt),
      backups: backupsSection(server, readAt),
      database: databaseSection(report, engine, server, readAt),
      services: servicesSection(env, report, engine, readAt),
      sign_ins: signInsSection(signIns, readAt),
    },
  };
}

/** Never throws. An older hub answers 400 or 404: it only misses the details. */
export async function sendHealthDetails(env: Env, hub: { base: string; key: string }, report: Report): Promise<boolean> {
  try {
    const res = await fetch(`${hub.base}/api/v1/sys/health/details`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hub.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(await buildHealthDetails(env, report)),
      signal: AbortSignal.timeout(SEND_WAIT_MS),
    });
    if (!res.ok) console.error('IT Hub did not take the health details', res.status);
    return res.ok;
  } catch (e) {
    console.error('Health details not sent', e instanceof Error ? e.message : e);
    return false;
  }
}
