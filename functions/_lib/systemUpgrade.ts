/** The maintenance switch at the website's door: in front of every /api route and before any database work
 *  (functions/api/_middleware.ts). The supply chain engine asks the same switch under the same code, so the two close
 *  and open together. docs/MAINTENANCE-SWITCH.md. */
import { type Env, all, afterResponse } from './db';
import { readCookie, readSession, timingSafeEqualStr } from './auth';
import { peopleWithAccess } from './access';
import { notifyUsers } from './notify';
import { pathOf } from './review';
import { upgradeHome } from './systemUpgradeHome';
import { processChannexBookingFeed } from './channexBookingSync';
import { processChannexMessagesAndReviews } from './channexMessageSync';
import { flushChannexQueue } from './channexQueue';
import { SAVE_TRUSTS_MS, upgradeCode, upgradeStatus, type UpgradeHome } from '../../engine/backend/src/conts/system-upgrade/state';
import { box, heldCounts, rememberIfEmpty, timeToLook, underLease } from '../../engine/backend/src/conts/system-upgrade/held';
import { isRead, isTester, openedAt, ownStatus, refuse, testerPass, REFUSED_WORDS, TESTER_HEADER, UPGRADE_STATUS_PATH, type Readiness } from '../../engine/backend/src/conts/system-upgrade/door';
// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag (wrangler.toml); the project has no @types/node.
import { AsyncLocalStorage as ALS } from 'node:async_hooks';

const CHANNEX = '/api/integrations/channex-webhook';
const CLOCK = '/api/field/clock';
const CLOCK_LINES = 12;

interface Pass { run<R>(pass: string, fn: () => R): R; getStore(): string | undefined }
const tester: Pass = new ALS();

/** A call to the supply chain engine. During maintenance a tester's call carries their code, or the engine refuses it. */
export function engineFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const pass = tester.getStore();
  if (!pass) return fetch(url, init);
  const headers = new Headers(init.headers);
  headers.set(TESTER_HEADER, pass);
  return fetch(url, { ...init, headers });
}

async function readiness(home: UpgradeHome, code: string | null): Promise<Readiness> {
  const counts = code ? await heldCounts(home, code) : null;
  const missing = [
    ...(code ? [] : ['The website does not know which system it is (SYSTEM_UPGRADE_CODE).']),
    ...(code && !counts ? ['The file store of the website does not answer.'] : []),
  ];
  return { missing, held: counts?.held ?? null, failed: counts?.failed ?? null };
}

/** Remembers that something waits, under a name that sorts by time. Nothing personal goes in. */
async function keep(home: UpgradeHome, code: string, kind: 'channex' | 'clock', note: Record<string, string>): Promise<void> {
  if (!home.files) throw new Error('no file store');
  await home.files.put(`${box(code, 'held')}${kind}-${new Date().toISOString()}-${crypto.randomUUID()}`, JSON.stringify(note));
}

const reason = (e: unknown) => (e instanceof Error ? e.message : e);

/** Channex calls with no news in the call itself: bookings wait in its feed until we acknowledge them, and messages and
 *  reviews are read from its lists. So "something came" is all there is to keep. */
async function keepChannexCall(request: Request, env: Env, home: UpgradeHome, code: string): Promise<boolean> {
  const secret = env.CHANNEX_WEBHOOK_SECRET;
  if (!secret || !timingSafeEqualStr(request.headers.get('x-channex-webhook-secret') ?? '', secret)) return false;
  try {
    await keep(home, code, 'channex', {});
    return true;
  } catch (e) {
    console.error('[system-upgrade] a Channex call could not be kept; Channex is refused and calls again', reason(e));
    return false;
  }
}

/** A refused clock-in is written down for HR: who and when, without the photo or the place. */
async function noteClockIn(request: Request, env: Env, home: UpgradeHome, code: string): Promise<void> {
  const at = new Date().toISOString();
  const session = await readSession(env.SESSION_SECRET, readCookie(request));
  if (session) await keep(home, code, 'clock', { userId: session.userId, at });
}

const clockTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

async function tellHr(env: Env, notes: { key: string; userId: string; at: string }[]): Promise<void> {
  const names = new Map((await all<{ id: string; full_name: string }>(env,
    'SELECT id, full_name FROM users WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))', JSON.stringify(notes.map(n => n.userId)))).map(u => [u.id, u.full_name]));
  const hr = (await peopleWithAccess(env, 'hr', 'edit')).map(p => p.id);
  const dedupeKey = `maintenance-${notes[0].key.split('/').pop()}`;
  await notifyUsers(env, { userIds: hr }, {
    kind: 'attendance.maintenance', title: 'Clock-ins during maintenance were not recorded',
    body: `${notes.map(n => `${names.get(n.userId) ?? 'Unknown'} pressed Clock in or out at ${clockTime.format(new Date(n.at))}`).join('. ')}. Please correct their times.`,
    link: '/hr/employees?tab=attendance', dedupeKey,
  });
  // notifyUsers never throws, so the notice itself is looked for.
  const sent = await all(env, 'SELECT 1 FROM user_notifications WHERE dedupe_key = ? LIMIT 1', dedupeKey);
  if (!sent.length) throw new Error('the clock-in notice reached nobody');
}

/** After an opening: bookings, messages and reviews are fetched, and HR is told of refused clock-ins. A note leaves the
 *  store only when its work is done. */
async function catchUp(env: Env, home: UpgradeHome, code: string): Promise<void> {
  const files = home.files!;
  const waiting = async (kind: string) => (await files.list({ prefix: `${box(code, 'held')}${kind}-`, limit: 500 })).objects.map(o => o.key);
  await underLease(home, code, async (keepLease) => {
    const calls = await waiting('channex');
    if (calls.length) {
      const bookings = await processChannexBookingFeed(env);
      if (bookings.processed > 0) await flushChannexQueue(env).catch((e: unknown) => console.error('[system-upgrade] nights not sent, the next minute tries again', reason(e)));
      const rest = await processChannexMessagesAndReviews(env);
      if (bookings.failed || rest.incomplete) console.error('[system-upgrade] Channex could not be read to the end: again in a moment');
      else await files.delete(calls);
    }
    const clocks = await waiting('clock');
    for (let i = 0; i < clocks.length; i += CLOCK_LINES) {
      if (!(await keepLease())) return;
      const keys = clocks.slice(i, i + CLOCK_LINES);
      const notes = await Promise.all(keys.map(async key => ({ key, ...(await (await files.get(key))!.json<{ userId: string; at: string }>()) })));
      await tellHr(env, notes);
      await files.delete(keys);
    }
  });
}

/** `run` is the website as it was. */
export async function siteDoor(ctx: { request: Request; env: Env; waitUntil: (p: Promise<unknown>) => void }, run: () => Promise<Response>): Promise<Response> {
  const { request, env } = ctx;
  const path = pathOf(request);
  const home = upgradeHome(env);
  const code = upgradeCode(home);
  const keepAlive = (work: Promise<unknown>) => ctx.waitUntil(work);
  /** What waited goes in, at the first request after the opening and behind it. */
  const afterOpening = (opened: number | null) => {
    if (!code || !home.files || opened === null || !timeToLook(code, opened)) return;
    void afterResponse(p => ctx.waitUntil(p), () => catchUp(env, home, code).then(() => rememberIfEmpty(home, code, opened)));
  };
  if (path === UPGRADE_STATUS_PATH && isRead(request)) {
    const answer = await ownStatus(request, home, code, keepAlive, () => readiness(home, code), {});
    if (code) afterOpening(openedAt(await upgradeStatus(home, code, keepAlive)));
    return answer;
  }
  if (!code || request.method === 'OPTIONS' || (path === '/api/health/db' && isRead(request))) return run();

  const fromChannex = path === CHANNEX && request.method === 'POST';
  const status = await upgradeStatus(home, code, keepAlive, fromChannex ? 0 : isRead(request) ? Infinity : SAVE_TRUSTS_MS);
  if (status.phase !== 'closed') {
    afterOpening(openedAt(status));
    return run();
  }
  if (await isTester(request, status)) return tester.run(testerPass(request), run);
  if (fromChannex && (await keepChannexCall(request, env, home, code))) return Response.json({ ok: true, held: true });
  if (path === CLOCK && request.method === 'POST') {
    ctx.waitUntil(noteClockIn(request, env, home, code).catch((e: unknown) => console.error('[system-upgrade] a refused clock-in was not noted', reason(e))));
  }
  return refuse(request, status, { error: { code: 'SYSTEM_UPGRADE', message: REFUSED_WORDS } }, {});
}
