// The part of the page timing meter that is in the entry script. The meter itself (page-speed.ts) is loaded after the
// app is mounted, to stay inside the entry budget (scripts/checks/entry-bundle.mjs); until it is here, the requests
// still out are kept and handed to it.
type End = () => void;
type Meter = { requestStarted(): End; renamePage(page: string | null): void; flush(leaving: boolean): void; takeRows(rows: unknown, requests?: unknown): void };

let meter: Meter | null = null;
const waiting = new Set<{ end?: End }>();
let skipFirst = false;
let loading = false;

/** Call before a request goes out; call the returned function when it is answered or failed. */
export function requestStarted(): End {
  if (meter) return meter.requestStarted();
  const request: { end?: End } = {};
  waiting.add(request);
  return () => { waiting.delete(request); request.end?.(); };
}

/** The sign-in screen is showing, whatever the address says: it is not counted. What was added up goes now, while nobody
 *  is signed in (the server refuses it), or it would be sent later under the name of the next person to sign in here. */
export function notMeasured() {
  if (meter) { meter.renamePage(null); meter.flush(false); }
  else skipFirst = true;
}

/** What the supply chain screens measured (components/SupplyChainEngine.tsx). Dropped where nothing is timed: local
 *  development, staging, a preview. */
export const takeRows = (rows: unknown, requests?: unknown) => meter?.takeRows(rows, requests);

/** True when a failed code download is the meter's own: the app works without it, so main.tsx does not reload the page.
 *  Safari's message names no file, so while the meter is loading one without a file name is taken to be the meter's. */
export const isMeterFailure = (msg: string) => msg.includes('pageSpeedBrowser') || (loading && !msg.includes('/assets/'));

export function loadPageSpeed(load: () => Promise<{ start: () => Meter }> = () => import('./pageSpeedBrowser')) {
  loading = true;
  return load().then(({ start }) => {
    meter = start();
    if (skipFirst) meter.renamePage(null);
    for (const request of waiting) request.end = meter.requestStarted();
    waiting.clear();
  }).catch(() => { /* measuring must never disturb the page */ }).finally(() => { loading = false; });
}
