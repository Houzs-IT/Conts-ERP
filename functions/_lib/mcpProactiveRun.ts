/**
 * AI Connector round 4d: the runs behind the morning brief (D1), urgent alerts (D2) and the Monday data gaps (D4).
 * Called by POST /api/mcp/proactive/tick (every 15 minutes from the cron worker, functions/_lib/cronJobs.ts
 * aiBriefTick) and by the person opening their brief (functions/api/ai-connector/brief/preview.ts).
 *
 * AS THE PERSON, ALWAYS. Each run issues the person a connector token of their own (client mcpc_morning_brief, five
 * minutes) and revokes it in `finally`. The token is checked like any AI app's (resolveAccessToken: active, a desk
 * account, approved or management), so someone switched off or no longer approved gets nothing. The brief is the
 * daily_brief tool through runToolAs (Monday: data_gaps too); the alert reads go through readAsPerson. Both are the same
 * readValue path as a question from Claude: the session middleware's module gate, then each handler's own checks, then
 * credential fields stripped. There is no service account, and arrears are only read for someone whose Finance level is
 * above No access.
 *
 * BOUNDED + IDEMPOTENT. At most maxBriefsPerTick briefs and maxPeoplePerTick alert checks per tick, a 20 s budget,
 * people one at a time. One brief per person per Malaysia day (the key "brief" is claimed before building); every alert
 * key at most once per person per day (claimed before the notice). Both arrive as in-app notices (notify.ts
 * notifyUsers), never by email. Each one is logged in mcp_proactive_sends, never its text.
 */
import { type Env, nowIso, run } from './db';
import { notifyUsers } from './notify';
import { gateFor } from './mcpActionTools';
import { rememberVerified } from './mcpInner';
import { issueTokens, resolveAccessToken, revokeToken, type McpIdentity } from './mcpStore';
import { BRIEF_CLIENT_ID } from './mcpMore';
import { readAsPerson, runToolAs, type PersonRead } from './mcpServer';
import { stripQuoted } from './mcpRedact';
import { parseQuickText } from './mcpVisibility';
import { originOf } from './mcpDiscovery';
import {
  PROACTIVE_CONFIG, alertsToSend, buildBriefView, computeAlerts, debounceSince, isMonday, mytNow, pickTickWork, type Brief, type MytNow,
} from './mcpProactive';
import {
  activeSubscribers, claimKeys, logSend, markAlertChecked, releaseKeys, sentKeys, usersWithKey, type Subscriber,
} from './mcpProactiveStore';

type Obj = Record<string, unknown>;
type WaitUntil = (p: Promise<unknown>) => void;
export interface RunCtx { request: Request; env: Env; waitUntil: WaitUntil }
export interface Person { userId: string }

/** The token the brief runs on lives this long, and is revoked as soon as the run ends anyway. */
const TOKEN_TTL_MS = 5 * 60_000;

/** The address staff use (APP_ORIGIN) when set, else the address this request came in on: links to it become paths. */
export function appOrigin(c: RunCtx): string {
  const configured = (c.env.APP_ORIGIN ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\//.test(configured) ? configured : originOf(c.request);
}

let clientReady = false;
/** The brief's own OAuth client row, so its calls show as "Morning brief" in Recent lookups. */
async function ensureBriefClient(env: Env): Promise<void> {
  if (clientReady) return;
  await run(env, `INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, 'Morning brief', '[]', ?) ON CONFLICT (client_id) DO NOTHING`, BRIEF_CLIENT_ID, nowIso());
  clientReady = true;
}

/** Run `fn` with a fresh connector token of the person's own; always revoked afterwards. Null when the AI Connector
 *  would not let them in right now (switched off, approval removed, not a desk account). */
export async function withPersonToken<T>(c: RunCtx, userId: string, fn: (id: McpIdentity, token: string) => Promise<T>): Promise<T | null> {
  await ensureBriefClient(c.env);
  const tok = await issueTokens(c.env, userId, BRIEF_CLIENT_ID, TOKEN_TTL_MS);
  try {
    const id = await resolveAccessToken(c.env, tok.accessToken);
    if (!id) return null;
    // Its reads mask by the person's own role (mcpRedact.ts), as their own tool calls do.
    rememberVerified(tok.accessToken, id);
    return await fn(id, tok.accessToken);
  } finally {
    await revokeToken(c.env, tok.tokenId, null).catch(() => 0);
  }
}

/** A quick answer's JSON: structuredContent when present, else the text parsed. */
function answerValue(r: { content: { type: string; text?: string }[]; structuredContent?: Obj; isError?: boolean }): { ok: true; value: Obj } | { ok: false; message: string } {
  const t = r.content[0]?.text ?? '';
  if (r.isError) return { ok: false, message: t.slice(0, 200) };
  const sc = r.structuredContent;
  if (sc && !(Object.keys(sc).length === 1 && 'text' in sc)) return { ok: true, value: stripQuoted(sc) };
  const q = parseQuickText(t);
  return q ? { ok: true, value: stripQuoted(q) } : { ok: false, message: 'the answer could not be read' };
}

export type BuiltBrief = ({ ok: true } & Brief) | { ok: false; message: string };

/** The brief AS THE PERSON: daily_brief (+ data_gaps when asked) through runToolAs. */
export async function buildBrief(c: RunCtx, id: McpIdentity, token: string, opts: { withGaps: boolean }): Promise<BuiltBrief> {
  const b = answerValue(await runToolAs(c.request, c.env, c.waitUntil, id, token, 'daily_brief', {}));
  if (!b.ok) return { ok: false, message: `daily_brief: ${b.message}` };
  let gaps: Obj | null = null;
  if (opts.withGaps) {
    const g = answerValue(await runToolAs(c.request, c.env, c.waitUntil, id, token, 'data_gaps', {}));
    gaps = g.ok ? g.value : null; // no access to any of its lists: no gaps section
  }
  return { ok: true, ...buildBriefView({ brief: b.value, gaps, origin: appOrigin(c) }) };
}

/** Where the brief is read in the app. */
export const BRIEF_LINK = '/system/ai-connector?brief=1';

export type PersonResult = { skipped?: string; brief?: 'sent' | 'failed' | 'already'; alerts?: number; alertError?: string };

/** One person on one tick: the brief if due, then the alert check if due. Never throws. */
export async function runPerson(c: RunCtx, s: Subscriber, now: MytNow, wantBrief: boolean, wantAlerts: boolean): Promise<PersonResult> {
  const out: PersonResult = {};
  const done = await withPersonToken(c, s.userId, async (id, token) => {
    if (wantBrief) {
      const claimed = await claimKeys(c.env, s.userId, ['brief'], now.day);
      if (!claimed.length) out.brief = 'already';
      else {
        const gaps = isMonday(now);
        let built: BuiltBrief;
        let written = 0;
        try {
          built = await buildBrief(c, id, token, { withGaps: gaps });
          if (built.ok) written = (await notifyUsers(c.env, [s.userId], { kind: 'ai.brief', title: built.title, body: built.summary, link: BRIEF_LINK, dedupeKey: `ai-brief-${now.day}` })).created;
        } catch (e) { built = { ok: false, message: e instanceof Error ? e.message : String(e) }; }
        if (!built.ok || !written) {
          const message = built.ok ? 'the notice could not be written' : built.message;
          // Give the claim back so a later tick today can retry (until the cutoff).
          await releaseKeys(c.env, s.userId, ['brief'], now.day).catch(() => {});
          await logSend(c.env, { userId: s.userId, kind: 'brief', day: now.day, items: 0, status: 'failed', note: message });
          out.brief = 'failed';
        } else {
          await logSend(c.env, { userId: s.userId, kind: 'brief', day: now.day, items: built.items, status: 'sent', note: gaps ? 'with data gaps' : '' });
          out.brief = 'sent';
        }
      }
    }
    if (wantAlerts) {
      try {
        const finance = (await gateFor(c.env, s.userId).level('finance')) !== 'none';
        const read = (path: string, q?: Obj): Promise<PersonRead | null> => readAsPerson(c.request, c.env, c.waitUntil, token, path, q);
        const [ex, mnt, guests, invoices] = await Promise.all([
          read('/api/dashboard/exceptions'),
          read('/api/maintenance/issues', { view: 'open', limit: 200 }),
          finance ? read('/api/reservations', { view: 'all', todo: 'unpaid', size: 100 }) : Promise.resolve(null),
          finance ? read('/api/sales-invoices') : Promise.resolve(null),
        ]);
        const v = (r: PersonRead | null) => (r && r.ok ? r.value : null);
        const alerts = computeAlerts({ today: now.day, exceptions: v(ex), maintenance: v(mnt), canSeeFinance: finance, guestsOwing: v(guests), invoices: v(invoices) });
        const fresh = alertsToSend(alerts, await sentKeys(c.env, s.userId, alerts.map(a => a.key), debounceSince(now.day)), now.day);
        const claimed = new Set(await claimKeys(c.env, s.userId, fresh.map(a => a.key).slice(0, PROACTIVE_CONFIG.alerts.maxPerCheck), now.day));
        const send = fresh.filter(a => claimed.has(a.key));
        const lost: string[] = [];
        for (const a of send) {
          const { created } = await notifyUsers(c.env, [s.userId], { kind: 'ai.alert', title: a.title, body: a.detail, link: a.link, dedupeKey: `ai-alert-${a.key}-${now.day}` });
          if (!created) lost.push(a.key);
        }
        // A notice that could not be written gives its claim back, for the next check.
        await releaseKeys(c.env, s.userId, lost, now.day).catch(() => {});
        if (send.length > lost.length) await logSend(c.env, { userId: s.userId, kind: 'alert', day: now.day, items: send.length - lost.length, status: 'sent', note: [...new Set(send.map(a => a.kind))].join(',') });
        out.alerts = send.length - lost.length;
      } catch (e) {
        out.alertError = (e instanceof Error ? e.message : String(e)).slice(0, 120);
      } finally {
        await markAlertChecked(c.env, s.userId).catch(() => {});
      }
    }
    return true;
  });
  if (done === null) {
    out.skipped = 'AI Connector not allowed for this account right now';
    if (wantAlerts) await markAlertChecked(c.env, s.userId).catch(() => {});
  }
  return out;
}

export interface TickReport {
  subscribers: number; briefsDue: number; alertChecksDue: number;
  briefsSent: number; briefsFailed: number; alertEmails: number; alertLines: number; alertErrors: number; skipped: number; peopleDone: number; peopleDeferred: number; ms: number;
}

/** One tick. `dryRun`: the counts only, nothing built or sent. */
export async function runTick(c: RunCtx, opts: { dryRun?: boolean; now?: Date } = {}): Promise<TickReport | { dryRun: true; subscribers: number; briefsDue: number; alertChecksDue: number }> {
  const t0 = Date.now();
  const now = mytNow(opts.now);
  const subs = await activeSubscribers(c.env);
  const work = pickTickWork(subs, now, await usersWithKey(c.env, 'brief', now.day), (opts.now ?? new Date()).getTime());
  if (opts.dryRun) return { dryRun: true, subscribers: subs.length, briefsDue: work.briefs.length, alertChecksDue: work.alerts.length };
  const byId = new Map<string, { s: Subscriber; brief: boolean; alerts: boolean }>();
  for (const s of work.briefs) byId.set(s.userId, { s, brief: true, alerts: false });
  for (const s of work.alerts) byId.set(s.userId, { s, brief: byId.get(s.userId)?.brief ?? false, alerts: true });
  const r: TickReport = { subscribers: subs.length, briefsDue: work.briefs.length, alertChecksDue: work.alerts.length, briefsSent: 0, briefsFailed: 0, alertEmails: 0, alertLines: 0, alertErrors: 0, skipped: 0, peopleDone: 0, peopleDeferred: 0, ms: 0 };
  // One person at a time (bounded above): each runs on a token of their own, so their reads are only ever theirs.
  for (const { s, brief, alerts } of byId.values()) {
    if (Date.now() - t0 > PROACTIVE_CONFIG.tickBudgetMs) { r.peopleDeferred += 1; continue; }
    try {
      const p = await runPerson(c, s, now, brief, alerts);
      if (p.skipped) r.skipped += 1;
      if (p.brief === 'sent') r.briefsSent += 1;
      if (p.brief === 'failed') r.briefsFailed += 1;
      if (p.alerts) { r.alertEmails += 1; r.alertLines += p.alerts; }
      if (p.alertError) r.alertErrors += 1;
    } catch (e) {
      console.error('AI brief: one person failed', e instanceof Error ? e.message : e);
      r.alertErrors += 1;
    }
    r.peopleDone += 1;
  }
  r.ms = Date.now() - t0;
  return r;
}
