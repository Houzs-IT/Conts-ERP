import { useEffect, useState } from 'react';
import { api } from './api';
import type { BadgeKey } from './navigation';

interface UnreadNotices { unread: number; latest: string | null }

export interface NavCounts extends Partial<Record<BadgeKey, number>> {
  channels?: { units: number; lastSentAt: string | null; failed: number };
  /** Whether money actions wait for a second person (Settings > Approvals). */
  approvalsOn?: boolean;
  /** What the bell lists: the same live events that drive the menu counts. */
  alerts?: { key: string; title: string; body: string; target: string; tone: 'critical' | 'warning' | 'info'; count: number }[];
  notifications?: UnreadNotices;
}

/**
 * One shared /api/nav/badges request for the whole shell. The sidebar, the phone drawer and the top bar
 * all read this store, so a page load asks once (it used to ask three or four times). It refreshes every
 * 60 seconds, and on a page change when the last answer is older than 15 seconds, so a count still drops
 * soon after the work is done.
 */
let state: NavCounts | null = null;
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
let queued: Promise<void> | null = null;
let signIn = 0;
const listeners = new Set<(s: NavCounts | null) => void>();

/** The bell must not go quiet because a menu count failed, so its own count is asked for then. */
const readCounts = (): Promise<NavCounts> => api.get<NavCounts>('/nav/badges')
  .catch(async () => ({ ...state, notifications: await api.get<UnreadNotices>('/notifications/count') }));

function load(force = false): Promise<void> {
  const askedIn = signIn;
  if (inflight) {
    if (!force) return inflight;
    // The read on its way may have left before the save this refresh is for, so its answer is not shown.
    queued ??= inflight.then(() => { if (askedIn !== signIn) return; queued = null; return load(true); });
    return queued;
  }
  if (!force && Date.now() - fetchedAt < 15_000) return Promise.resolve();
  const read = readCounts()
    .then(r => { if (askedIn !== signIn || queued) return; state = r; fetchedAt = Date.now(); listeners.forEach(l => l(state)); })
    .catch(() => { if (askedIn === signIn) fetchedAt = Date.now(); })
    .finally(() => { if (inflight === read) inflight = null; });
  inflight = read;
  return read;
}

/** The counts are one person's: the next person signing in on this tab starts without them, late answers included. */
export function forgetNavCounts(): void {
  signIn += 1;
  state = null;
  fetchedAt = 0;
  inflight = null;
  queued = null;
}

let timer: number | undefined;
const onVisible = () => { if (document.visibilityState === 'visible') void load(true); };
export function useNavCounts(path?: string): NavCounts | null {
  const [s, setS] = useState<NavCounts | null>(state);
  useEffect(() => {
    listeners.add(setS);
    // A tab left open in the background does not ask (each ask is one request and eight queries, every
    // minute, all day); it catches up as soon as it is looked at again.
    if (listeners.size === 1) {
      timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, 60_000);
      document.addEventListener('visibilitychange', onVisible);
    }
    return () => { listeners.delete(setS); if (listeners.size === 0) { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); } };
  }, []);
  useEffect(() => { void load(); }, [path]);
  return s;
}

const PAGE_OPENING_MS = 5_000;
const OUTSIDE_COUNT_MIN_DELAY_MS = 2_000;
const OUTSIDE_COUNT_IDLE_TIMEOUT_MS = 5_000;

/** Holds a count from another system back until the page's own reads have had their turn; once the page has opened, it
 *  runs at once (the phone's Menu asks each time it opens). Returns the cancel while it waits. */
export function afterPageReads(run: () => void): (() => void) | null {
  if (performance.now() > PAGE_OPENING_MS) { run(); return null; }
  let idleId: number | undefined;
  const timerId = window.setTimeout(() => {
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === 'function') idleId = window.requestIdleCallback(run, { timeout: OUTSIDE_COUNT_IDLE_TIMEOUT_MS });
    else run();
  }, OUTSIDE_COUNT_MIN_DELAY_MS);
  return () => { window.clearTimeout(timerId); if (idleId !== undefined) window.cancelIdleCallback(idleId); };
}

/** After an action that changes a count (a statement sent, a job closed), ask again straight away. */
export const refreshNavCounts = () => load(true);
