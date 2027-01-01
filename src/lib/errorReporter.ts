// Tells the server what went wrong on this screen (POST /api/client-errors), from the design of Houzs ERP's
// errorReporter.ts. It must never change how the app behaves: everything here is caught and nothing is retried.
// Loaded after the app (main.tsx), because the first download is at its size limit (scripts/checks/entry-bundle.mjs).
import { cleanAddress, cleanMessage, type ErrorKind } from './errorText';

export interface Report { happenedAt: string; kind: ErrorKind; page: string; api?: string; status?: number; message: string; count: number }
export interface Fault { kind: ErrorKind; error?: unknown; api?: string; status?: number; message?: string }

const FLUSH_MS = 3 * 60_000;
/** A crash is followed by Reload or a closed tab, so it does not wait. */
const CRASH_FLUSH_MS = 2_000;
export const BATCH_MAX = 20;
/** Per page load, so a screen failing in a loop cannot keep sending. */
export const PAGE_LOAD_MAX = 100;
/** Browser noise with nothing to fix. */
const IGNORED = /^(ResizeObserver loop|Script error\.?$)|AbortError/i;

const queue = new Map<string, Report>();
let taken = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let dueAt = Infinity;
let installed = false;

function textOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return typeof error === 'string' ? error : String((error as { message?: unknown })?.message ?? error);
}

function schedule(ms: number) {
  const at = Date.now() + ms;
  if (at >= dueAt) return;
  clearTimeout(timer);
  dueAt = at;
  timer = setTimeout(flush, ms);
  (timer as unknown as { unref?: () => void }).unref?.();
}

export function report(fault: Fault) {
  try {
    // Second tries come in bursts when the database hiccups: they get half the room, so a crash after them is still said.
    const room = fault.kind === 'retried' ? 0.5 : 1;
    if (taken >= PAGE_LOAD_MAX * room) return;
    const api = fault.api ? cleanAddress(fault.api) : undefined;
    const message = cleanMessage(fault.message ?? (fault.error === undefined ? `${fault.status ?? ''} ${api ?? ''}` : textOf(fault.error)));
    if (!message || IGNORED.test(message)) return;
    const page = cleanAddress(window.location.pathname);
    const key = [fault.kind, page, api, fault.status, message].join('|');
    const same = queue.get(key);
    if (!same && queue.size >= BATCH_MAX * room) return;
    taken++;
    if (same) same.count++;
    else queue.set(key, { happenedAt: new Date().toISOString(), kind: fault.kind, page, api, status: fault.status, message, count: 1 });
    schedule(fault.kind === 'crash' ? CRASH_FLUSH_MS : FLUSH_MS);
  } catch { /* reporting never fails the app */ }
}

/** Sends what is waiting. Offline, signed out or refused: the batch is dropped. */
export function flush() {
  try {
    clearTimeout(timer);
    dueAt = Infinity;
    if (!queue.size) return;
    const events = [...queue.values()];
    queue.clear();
    if (navigator.onLine === false) return;
    // Plain fetch, not lib/api: a report must not empty the screens' kept answers, show a message or sign anyone out.
    void fetch('/api/client-errors', {
      method: 'POST', credentials: 'include', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }),
    }).catch(() => {});
  } catch { /* as above */ }
}

/** Starts watching. Once per page load, and not on the dev server, whose errors are work in progress. */
export function installErrorReporting() {
  if (installed || import.meta.env?.DEV) return;
  installed = true;
  window.addEventListener('error', e => report({ kind: 'unhandled', error: e.error ?? e.message }));
  window.addEventListener('unhandledrejection', e => {
    // A refusal from the server is shown by its screen, and a 5xx arrives below on its own.
    if ((e.reason as { name?: string })?.name !== 'ApiFailure') report({ kind: 'unhandled', error: e.reason });
  });
  // Said by lib/api.ts for a request that failed on the server, was slow or was never answered.
  window.addEventListener('conts:request-problem', e => report((e as CustomEvent<Fault>).detail));
  window.addEventListener('pagehide', flush);
}
