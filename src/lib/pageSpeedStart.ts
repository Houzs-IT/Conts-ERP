// The part of the page timing meter that is in the entry script. The meter itself (page-speed.ts) is loaded after the
// app is mounted, to stay inside the entry budget (scripts/checks/entry-bundle.mjs); until it is here, the requests
// still out are kept and handed to it.
type End = () => void;
type Meter = { requestStarted(): End; renamePage(page: string | null): void };

let meter: Meter | null = null;
const waiting = new Set<{ end?: End }>();
let skipFirst = false;

/** Call before a request goes out; call the returned function when it is answered or failed. */
export function requestStarted(): End {
  if (meter) return meter.requestStarted();
  const request: { end?: End } = {};
  waiting.add(request);
  return () => { waiting.delete(request); request.end?.(); };
}

/** The screen now showing is not the page in the address (the sign-in screen): it is not counted. */
export function notMeasured() {
  if (meter) meter.renamePage(null);
  else skipFirst = true;
}

export function loadPageSpeed(load: () => Promise<{ start: () => Meter }> = () => import('./pageSpeedBrowser')) {
  return load().then(({ start }) => {
    meter = start();
    if (skipFirst) meter.renamePage(null);
    for (const request of waiting) request.end = meter.requestStarted();
    waiting.clear();
  }).catch(() => { /* measuring must never disturb the page */ });
}
