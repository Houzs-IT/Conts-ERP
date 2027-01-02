import { lazy, type ComponentType } from 'react';
import { requestStarted } from './pageSpeedStart';

/** How long a screen waits for a reload that was started before it gives up and shows CrashScreen's Reload button. */
const RELOAD_MS = 15_000;
let reloadAt = -RELOAD_MS;

/** main.tsx calls this when it reloads the page for a file a newer release removed. */
export function reloadStarted() { reloadAt = performance.now(); }

/** Keeps the screen loading until the reload takes the page away. Should the reload never happen (the browser asked and
 *  the person stayed), it ends as the missing file it is, which CrashScreen words as a newer version with a Reload button. */
const untilReloaded = () => new Promise<never>((_, refuse) => {
  setTimeout(() => refuse(new Error('Failed to fetch dynamically imported module')), RELOAD_MS);
});

/**
 * `lazy()` for a page, with the download of the page's own code counted in the page's time.
 *
 * Every page here is code-split, so opening one starts a download before the page can ask the server for anything.
 * Without this, the meter saw an empty page draw its spinner, went quiet half a second later and wrote down that time
 * (tens of milliseconds) — and because the opening was closed by then, the page's own requests, which only start once
 * the code has arrived, were not counted at all. A four-second page was recorded as the fastest page in the system.
 *
 * React calls the factory once per page and keeps the result, so only the first opening carries the download.
 *
 * While the page reloads itself for a newer release, a missing file answers nothing (main.tsx stops Vite's error), or
 * fails because a loader reads a name off that nothing. Either one drew a crash for the moment before the reload and was
 * reported as a fault (31 Dec 2026 and 1 Jan 2027), so the screen stays loading instead.
 */
// `ComponentType<any>` is React's own bound for lazy(). Anything narrower refuses a screen that takes props.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => {
    const answered = requestStarted();
    return load().finally(answered).then(
      page => page ?? untilReloaded(),
      error => { if (performance.now() - reloadAt < RELOAD_MS) return untilReloaded(); throw error; },
    );
  });
}
