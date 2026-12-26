// Front-end telemetry (ported from Hookka): how long screens take, which ones are stuck, what breaks, per screen and
// per person. Events are batched and sent to /api/fe-rum/event, which writes them to Cloudflare Analytics Engine; the
// readers are /api/system/health/fe-perf, fe-errors, fe-stuck and fe-api. Best effort: a lost batch is fine.
//
// Every address goes through maskPath (no query, no link codes, no record ids). Nothing runs until initFeRum().
import { maskPath, scrubText } from './feRumMask';

type RumEvent =
  | { kind: 'error'; route: string; msg: string; stack: string; ts: number }
  | { kind: 'perf'; route: string; metric: string; value: number; ts: number }
  | { kind: 'api'; route: string; endpoint: string; method: string; status: number; value: number; ts: number }
  | { kind: 'stuck'; route: string; value: number; ts: number };

const ENDPOINT = '/api/fe-rum/event';
const FLUSH_EVERY_MS = 10_000;
const FLUSH_TIMEOUT_MS = 15_000;
const MAX_BATCH = 50;
export const STUCK_AFTER_MS = 15_000;
/** A call this slow is reported even when it succeeded. */
export const SLOW_CALL_MS = 3_000;
/** Longer than this is a sleeping phone or a frozen tab, not time spent on the wire. */
const MAX_PLAUSIBLE_MS = 120_000;
const SIGN_IN_CALL = /^\/api\/auth\/login/;

let inited = false;
let queue: RumEvent[] = [];
let flushTimer: ReturnType<typeof setInterval> | undefined;

/** Set while a screen has no address of its own (the sign-in screen shows on any address). */
let screenLabel: string | null = null;
let lastPath = '';
let moved = false;
let loginReadySent = false;

let stuckTimer: ReturnType<typeof setTimeout> | undefined;
let stuckRoute = '';
let stuckFrom = 0;
/** Since arriving on the screen: did the server answer well, or fail. And how many calls are still out. */
let answered = false;
let failed = false;
let pending = 0;

function currentRoute(): string {
  return screenLabel ?? maskPath(window.location.pathname);
}

function push(ev: RumEvent): void {
  queue.push(ev);
  if (queue.length > MAX_BATCH * 4) queue = queue.slice(-MAX_BATCH * 4);
}

async function flush(): Promise<void> {
  if (queue.length === 0) return;
  const events = queue.splice(0, MAX_BATCH);
  // Not AbortSignal.timeout: older iPhones do not have it.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), FLUSH_TIMEOUT_MS);
  try {
    // Plain fetch, not lib/api.ts: the beacon must never time or report itself.
    await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }), credentials: 'include', keepalive: true, signal: stop.signal });
  } catch {
    // Dropped: putting them back could loop for as long as the network is down.
  } finally {
    clearTimeout(timer);
  }
}

/** One measured time of a step on the current screen. */
export function reportPerf(metric: string, value: number): void {
  if (!inited || !Number.isFinite(value) || value < 0 || value > MAX_PLAUSIBLE_MS) return;
  push({ kind: 'perf', route: currentRoute(), metric: metric.slice(0, 32), value: Math.round(value), ts: Date.now() });
}

/** A fault in the page. CrashScreen reports drawing errors here: they never reach window's "error" event. */
export function reportError(error: unknown, fallback = 'Error'): void {
  if (!inited) return;
  const err = error instanceof Error ? error : null;
  const msg = err?.message || (typeof error === 'string' ? error : '') || fallback;
  const stack = (err?.stack ?? '').split('\n').slice(0, 4).join(' | ');
  push({ kind: 'error', route: currentRoute(), msg: scrubText(msg).slice(0, 200), stack: scrubText(stack).slice(0, 400), ts: Date.now() });
}

/**
 * lib/api.ts calls this as it sends a request, and the returned function once it is over: with the status (0 when no
 * answer came), or null when the screen itself cancelled it. Only slow or failed calls are sent on.
 */
export function apiStarted(method: string, path: string): (status: number | null) => void {
  if (!inited) return () => {};
  const endpoint = maskPath(`/api${path}`);
  const signIn = SIGN_IN_CALL.test(endpoint);
  // Someone signing in is waiting from this press, not from when the screen opened.
  if (signIn) armStuckTimer();
  const from = performance.now();
  pending++;
  let over = false;
  return (status) => {
    if (over) return;
    over = true;
    pending--;
    if (status === null) return;
    const duration = performance.now() - from;
    if (duration > MAX_PLAUSIBLE_MS) return;
    if (status >= 200 && status < 400) answered = true;
    if (status === 0 || status >= 500) failed = true;
    if (signIn) reportPerf('sign_in', duration);
    // "Are you signed in?" answered "no" is the normal start of the sign-in screen, not a failed call.
    const expected = status < 400 || (status === 401 && endpoint === '/api/auth/session');
    if (duration < SLOW_CALL_MS && status !== 0 && expected) return;
    push({ kind: 'api', route: currentRoute(), endpoint: endpoint.slice(0, 200), method: method.toUpperCase().slice(0, 8), status, value: Math.round(duration), ts: Date.now() });
  };
}

/**
 * Stuck: 15 s on a screen with no good answer from the server, while something is still out or has failed. A screen
 * that asked for nothing (shown from what was already read) is not stuck.
 */
function armStuckTimer(): void {
  clearTimeout(stuckTimer);
  answered = false;
  failed = false;
  stuckRoute = currentRoute();
  stuckFrom = performance.now();
  stuckTimer = setTimeout(() => {
    const waited = performance.now() - stuckFrom;
    // A timer that fires far too late slept with the phone.
    if (answered || (pending === 0 && !failed) || waited > STUCK_AFTER_MS * 2 || document.visibilityState === 'hidden') return;
    push({ kind: 'stuck', route: stuckRoute, value: Math.round(waited), ts: Date.now() });
  }, STUCK_AFTER_MS);
}

/** Which screen was open when: a long task is reported after it ends, perhaps on the next screen. */
export type RouteVisit = { at: number; route: string };
let routeLog: RouteVisit[] = [];
export function routeAt(log: readonly RouteVisit[], t: number): string | null {
  for (let i = log.length - 1; i >= 0; i--) if (log[i].at <= t) return log[i].route;
  return null;
}
function noteRoute(at: number): void {
  const route = currentRoute();
  if (routeLog[routeLog.length - 1]?.route !== route) routeLog = [...routeLog, { at, route }].slice(-20);
}

/** Names a screen that has no address of its own; null when it is gone. */
export function setScreenLabel(label: string | null): void {
  screenLabel = label;
  if (!inited) return;
  noteRoute(performance.now());
  if (!label) return armStuckTimer();
  // Same wait, under the screen's own name.
  stuckRoute = label;
  // How long opening the app took to reach the sign-in screen.
  if (label === '/login' && !moved && !loginReadySent) {
    loginReadySent = true;
    reportPerf('login_ready', performance.now());
  }
}

/** After any URL change: time from the click to a painted screen. A filter written into the URL is the same screen. */
function onUrlChange(from: number): void {
  const path = window.location.pathname;
  if (path === lastPath) return;
  lastPath = path;
  moved = true;
  const route = maskPath(path);
  noteRoute(from);
  // After the router has drawn, so a sign-in screen that is leaving does not give its name to the next one.
  queueMicrotask(armStuckTimer);
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
    const duration = Math.round(performance.now() - from);
    if (duration > 0 && duration < 30_000) push({ kind: 'perf', route, metric: 'nav', value: duration, ts: Date.now() });
  }, 0)));
}

/** React Router changes screens with pushState / replaceState / popstate, which the browser does not time. */
function watchNavigation(): void {
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = history[name].bind(history);
    history[name] = (...args: Parameters<History['pushState']>) => {
      const from = performance.now();
      original(...args);
      onUrlChange(from);
    };
  }
  window.addEventListener('popstate', () => onUrlChange(performance.now()));
}

function observe(type: string, handle: (entry: PerformanceEntry) => void): void {
  try {
    new PerformanceObserver(list => list.getEntries().forEach(handle)).observe({ type, buffered: true });
  } catch {
    // This browser does not measure it.
  }
}

/** Call once from src/main.tsx, before anything is read from the server. */
export function initFeRum(): void {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  lastPath = window.location.pathname;
  noteRoute(0);

  window.addEventListener('error', ev => reportError(ev.error, ev.message));
  window.addEventListener('unhandledrejection', ev => reportError(ev.reason, 'UnhandledRejection'));

  const perf = (metric: string, value: number, route = currentRoute()) => push({ kind: 'perf', route, metric, value: Math.round(value), ts: Date.now() });
  observe('longtask', e => perf('longtask', e.duration, routeAt(routeLog, e.startTime) ?? currentRoute()));
  observe('largest-contentful-paint', e => perf('lcp', e.startTime));
  observe('paint', e => { if (e.name === 'first-contentful-paint') perf('fcp', e.startTime); });
  // Chrome can hand the same page load over twice.
  let loaded = false;
  observe('navigation', e => {
    if (loaded) return;
    loaded = true;
    const nav = e as PerformanceNavigationTiming;
    perf('ttfb', nav.responseStart);
    perf('nav', nav.loadEventEnd || nav.domContentLoadedEventEnd);
  });

  watchNavigation();
  armStuckTimer();

  flushTimer = setInterval(() => void flush(), FLUSH_EVERY_MS);
  window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush(); });
  window.addEventListener('pagehide', () => void flush());
}

/** For tests: stops the timers. */
export function stopFeRum(): void {
  clearInterval(flushTimer);
  clearTimeout(stuckTimer);
}
