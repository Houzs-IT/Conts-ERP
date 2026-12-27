import { lazy, type ComponentType } from 'react';
import { requestStarted } from './pageSpeedStart';

/**
 * `lazy()` for a page, with the download of the page's own code counted in the page's time.
 *
 * Every page here is code-split, so opening one starts a download before the page can ask the server for anything.
 * Without this, the meter saw an empty page draw its spinner, went quiet half a second later and wrote down that time
 * (tens of milliseconds) — and because the opening was closed by then, the page's own requests, which only start once
 * the code has arrived, were not counted at all. A four-second page was recorded as the fastest page in the system.
 *
 * React calls the factory once per page and keeps the result, so only the first opening carries the download.
 */
// `ComponentType<any>` is React's own bound for lazy(). Anything narrower refuses a screen that takes props.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => {
    const answered = requestStarted();
    return load().finally(answered);
  });
}
