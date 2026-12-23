import { useEffect, useState } from 'react';
import { api } from './api';
import type { BadgeKey } from './navigation';

export interface NavCounts extends Partial<Record<BadgeKey, number>> {
  channels?: { units: number; lastSentAt: string | null; failed: number };
  /** Whether money actions wait for a second person (Settings > Approvals). */
  approvalsOn?: boolean;
  /** What the bell lists: the same live events that drive the menu counts. */
  alerts?: { key: string; title: string; body: string; target: string; tone: 'critical' | 'warning' | 'info'; count: number }[];
  notifications?: { unread: number; latest: string | null };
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
const listeners = new Set<(s: NavCounts | null) => void>();

function load(force = false): Promise<void> {
  if (inflight) {
    if (!force) return inflight;
    // The read on its way may have left before the save this refresh is for.
    queued ??= inflight.then(() => { queued = null; return load(true); });
    return queued;
  }
  if (!force && Date.now() - fetchedAt < 15_000) return Promise.resolve();
  inflight = api.get<NavCounts>('/nav/badges')
    .then(r => { state = r; fetchedAt = Date.now(); listeners.forEach(l => l(state)); })
    .catch(() => { fetchedAt = Date.now(); })
    .finally(() => { inflight = null; });
  return inflight;
}

let timer: number | undefined;
const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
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

const OUTSIDE_COUNT_MIN_DELAY_MS = 2_000;
const OUTSIDE_COUNT_IDLE_TIMEOUT_MS = 5_000;

/** Holds a count from another system back until the page's own reads have had their turn. Returns the cancel. */
export function afterPageReads(run: () => void): () => void {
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
