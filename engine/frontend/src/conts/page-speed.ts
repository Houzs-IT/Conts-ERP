// How long each page takes until its figures are on the screen. The browser adds
// the times up and sends the sums every few minutes. Only a page pattern leaves
// the browser: never an id, a search text or a token.
//
// A page is open from the moment the address changes (first load: from the start
// of the page load) until its requests are answered, drawn, and no new one has
// started for half a second. Requests after that (badges, polls) are not counted.
//
// One copy, used twice: Property OS (src/lib/pageSpeedBrowser.ts) times its own pages and sends the sums; the supply
// chain screens in its frame time theirs (pageTiming.ts) and hand the rows up, because only Property OS can send them.

export type PageSpeedRow = {
  page: string;
  device: "phone" | "desktop";
  /** Times opened. */
  n: number;
  total_ms: number;
  worst_ms: number;
  /** Opened in more than 3 seconds. */
  slow_n: number;
  /** Not finished after 15 seconds, or left while it was still loading that long. */
  stuck_n: number;
};

export const QUIET_MS = 500;
export const SLOW_MS = 3_000;
export const STUCK_MS = 15_000;
export const GIVE_UP_MS = 60_000;
export const SEND_EVERY_MS = 5 * 60_000;
const MAX_ROWS = 100;

// Which requests were slow or failed, and on which page. The browser keeps the time of every request by itself, so
// nothing is wrapped and nothing can go wrong with the request.
export type SlowRequest = { page: string; device: "phone" | "desktop"; path: string; slow_n: number; failed_n: number; worst_ms: number };
export type RequestTimes = {
  // Every request, slow or not.
  n: number;
  over_1500: number;
  over_2000: number;
  // Answered with a server error (500 and up). Safari does not tell the answer, so its failures are not counted.
  failed_n: number;
  slow: SlowRequest[];
};
export type RequestEntry = { name: string; initiatorType: string; startTime: number; duration: number; responseStatus?: number };

export const SLOW_REQUEST_MS = 3_000;
// Longer than this is a computer that slept or a phone that was locked, not a wait.
export const LONGEST_WAIT_MS = 60_000;
const MAX_SLOW_ROWS = 50;

const WORD = /^([a-z][a-zA-Z]*([-_][a-z][a-zA-Z]*)*|v\d)$/;
const LONGEST_WORD = 40;

// Null for anything that is not a question to one of our own servers.
export function requestPattern(address: string, ownOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(address, ownOrigin);
  } catch {
    return null;
  }
  if (url.origin !== ownOrigin && !url.pathname.includes("/api/")) return null;
  if (/\.[a-z0-9]{2,5}$/i.test(url.pathname) || url.pathname.endsWith("/page-speed")) return null;
  const parts = url.pathname.split("/").filter(Boolean).map((part) => (WORD.test(part) && part.length <= LONGEST_WORD ? part : ":id"));
  return `/${parts.join("/")}`.slice(0, 120);
}

export function createRequestTimes(deps: { pageAt: (ms: number) => string | null; isPhone: () => boolean; ownOrigin: string }) {
  let totals: RequestTimes = { n: 0, over_1500: 0, over_2000: 0, failed_n: 0, slow: [] };
  let slowRows = new Map<string, SlowRequest>();

  return {
    note(entry: RequestEntry) {
      if (entry.initiatorType !== "fetch" && entry.initiatorType !== "xmlhttprequest") return;
      const ms = Math.round(entry.duration);
      if (!(ms >= 0) || ms > LONGEST_WAIT_MS) return;
      const path = requestPattern(entry.name, deps.ownOrigin);
      const page = path && deps.pageAt(entry.startTime);
      if (!path || !page) return;
      const isFailed = (entry.responseStatus ?? 0) >= 500;
      const isSlow = ms >= SLOW_REQUEST_MS;
      totals.n += 1;
      if (ms >= 1_500) totals.over_1500 += 1;
      if (ms >= 2_000) totals.over_2000 += 1;
      if (isFailed) totals.failed_n += 1;
      if (!isSlow && !isFailed) return;
      const device = deps.isPhone() ? "phone" : "desktop";
      const key = `${device} ${page} ${path}`;
      let row = slowRows.get(key);
      if (!row) {
        if (slowRows.size >= MAX_SLOW_ROWS) return;
        row = { page, device, path, slow_n: 0, failed_n: 0, worst_ms: 0 };
        slowRows.set(key, row);
      }
      if (isSlow) row.slow_n += 1;
      if (isFailed) row.failed_n += 1;
      row.worst_ms = Math.max(row.worst_ms, ms);
    },

    /** Counts from the screens in a frame, added to this page's own. The device is this page's, a frame cannot tell. */
    add(given: unknown) {
      const more = given as RequestTimes | null | undefined;
      if (!more || !Array.isArray(more.slow)) return;
      if ([more.n, more.over_1500, more.over_2000, more.failed_n].some((v) => !Number.isSafeInteger(v) || v < 0)) return;
      totals.n += more.n; totals.over_1500 += more.over_1500; totals.over_2000 += more.over_2000; totals.failed_n += more.failed_n;
      const device = deps.isPhone() ? "phone" : "desktop";
      for (const sent of more.slow.slice(0, MAX_SLOW_ROWS) as (SlowRequest | null)[]) {
        if (!sent || ![sent.page, sent.path].every((name) => typeof name === "string" && name.length <= 120 && /^\/[a-zA-Z0-9/:_-]*$/.test(name))) continue;
        const { page, path, slow_n, failed_n, worst_ms } = sent;
        if ([slow_n, failed_n, worst_ms].some((v) => !Number.isSafeInteger(v) || v < 0)) continue;
        const key = `${device} ${page} ${path}`;
        const row = slowRows.get(key);
        if (row) { row.slow_n += slow_n; row.failed_n += failed_n; row.worst_ms = Math.max(row.worst_ms, worst_ms); }
        else if (slowRows.size < MAX_SLOW_ROWS) slowRows.set(key, { page, device, path, slow_n, failed_n, worst_ms });
      }
    },

    // What was counted since the last time, or null when there was nothing.
    take(): RequestTimes | null {
      if (totals.n === 0) return null;
      const taken = { ...totals, slow: [...slowRows.values()] };
      totals = { n: 0, over_1500: 0, over_2000: 0, failed_n: 0, slow: [] };
      slowRows = new Map();
      return taken;
    },
  };
}

// Hands every finished request to `note`, also those from before this ran. A hidden tab runs slowly, so its requests are left out.
export function watchRequestTimes(note: (entry: RequestEntry) => void): void {
  try {
    new PerformanceObserver((seen) => {
      if (document.hidden) return;
      for (const entry of seen.getEntries()) note(entry as unknown as RequestEntry);
    }).observe({ type: "resource", buffered: true });
  } catch {
    // An old browser measures no requests; the pages are still timed.
  }
}

type Opening = { page: string; startedAt: number; busy: number; doneAt: number };

export type PageSpeedDeps = {
  /** Sends the sums. Must never throw and never touch the page. `leaving` = the tab is being hidden or closed. */
  send: (rows: PageSpeedRow[], leaving: boolean, requests: RequestTimes | null) => void;
  isPhone: () => boolean;
  /** Milliseconds since the page load started. */
  now: () => number;
  /** Runs once the browser has drawn what is waiting to be drawn. */
  afterPaint: (run: () => void) => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  ownOrigin?: string;
};

/** How long to wait for the browser to draw before going on without it. */
export const FRAME_WAIT_MS = 250;

/**
 * Runs `run` once: after the next drawn frame, or after FRAME_WAIT_MS when no frame comes.
 *
 * A window that is not being drawn (covered by another window, or in a pane that is not shown) gets no animation
 * frame at all, and the browser does not always call such a page hidden. Waiting for the frame alone left every
 * opening unfinished until the 60 s give-up, so an ordinary page was written down as stuck for a minute: a false
 * alarm on the one figure meant to be believed. Seen on 27 Dec 2026 in a browser pane that was not on screen.
 */
export function afterPaintOrWait(frame: (run: () => void) => unknown, setTimer: (run: () => void, ms: number) => unknown, run: () => void) {
  let ran = false;
  const once = () => { if (!ran) { ran = true; run(); } };
  frame(() => frame(once));
  setTimer(once, FRAME_WAIT_MS);
}

export function createPageSpeed(deps: PageSpeedDeps) {
  const sums = new Map<string, PageSpeedRow>();
  let opening: Opening | null = null;
  let quietTimer: unknown = null;
  let giveUpTimer: unknown = null;
  let visits: { at: number; page: string | null }[] = [];

  const showPage = (page: string | null, at: number) => {
    visits = [{ at, page }, ...visits].slice(0, 20);
  };
  const pageAt = (ms: number) => visits.find((visit) => visit.at <= ms)?.page ?? null;
  const requests = createRequestTimes({ pageAt, isPhone: deps.isPhone, ownOrigin: deps.ownOrigin ?? "" });

  const stopTimers = () => {
    if (quietTimer !== null) deps.clearTimer(quietTimer);
    if (giveUpTimer !== null) deps.clearTimer(giveUpTimer);
    quietTimer = giveUpTimer = null;
  };

  const add = (page: string, ms: number) => {
    const device = deps.isPhone() ? "phone" : "desktop";
    const key = `${device} ${page}`;
    let row = sums.get(key);
    if (!row) {
      if (sums.size >= MAX_ROWS) return;
      row = { page, device, n: 0, total_ms: 0, worst_ms: 0, slow_n: 0, stuck_n: 0 };
      sums.set(key, row);
    }
    const whole = Math.max(0, Math.round(ms));
    row.n += 1;
    row.total_ms += whole;
    row.worst_ms = Math.max(row.worst_ms, whole);
    if (whole > SLOW_MS) row.slow_n += 1;
    if (whole >= STUCK_MS) row.stuck_n += 1;
  };

  const finish = (at: number) => {
    if (!opening) return;
    add(opening.page, at - opening.startedAt);
    opening = null;
    stopTimers();
  };

  const waitForQuiet = (mine: Opening) => {
    if (quietTimer !== null) deps.clearTimer(quietTimer);
    quietTimer = deps.setTimer(() => {
      quietTimer = null;
      if (opening === mine && mine.busy === 0) finish(mine.doneAt);
    }, QUIET_MS);
  };

  return {
    /** Call when the address or phone screen changes. `null` = a page that is not measured. */
    openPage(page: string | null, startedAt: number = deps.now()) {
      // Left while still loading: only a real wait counts, not someone clicking through.
      if (opening && deps.now() - opening.startedAt > SLOW_MS) finish(deps.now());
      opening = null;
      stopTimers();
      showPage(page, startedAt);
      if (!page) return;
      const mine: Opening = { page, startedAt, busy: 0, doneAt: startedAt };
      opening = mine;
      giveUpTimer = deps.setTimer(() => { if (opening === mine) finish(deps.now()); }, GIVE_UP_MS);
      deps.afterPaint(() => {
        if (opening !== mine) return;
        mine.doneAt = Math.max(mine.doneAt, deps.now());
        if (mine.busy === 0) waitForQuiet(mine);
      });
    },

    /** The address was replaced while the page was opening (a redirect): the same opening goes on under the new name. */
    renamePage(page: string | null) {
      if (!opening) { this.openPage(page); return; }
      showPage(page, opening.startedAt);
      if (page) opening.page = page;
      else { opening = null; stopTimers(); }
    },

    /** Nothing is timed (the tab is hidden), but later requests belong to this page. */
    showPage: (page: string | null) => showPage(page, deps.now()),

    noteRequest: (entry: RequestEntry) => requests.note(entry),

    /** Call before a request goes out; call the returned function when it is answered or failed. */
    requestStarted(): () => void {
      const mine = opening;
      if (!mine) return () => {};
      mine.busy += 1;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        deps.afterPaint(() => {
          mine.busy -= 1;
          if (opening !== mine) return;
          mine.doneAt = deps.now();
          if (mine.busy === 0) waitForQuiet(mine);
        });
      };
    },

    /** Rows measured by the screens in a frame, added to this page's own. A row that is not one is left out: one bad
     *  row would make the server refuse all of them. The device is this page's, a frame cannot tell. */
    takeRows(rows: unknown, asked?: unknown) {
      requests.add(asked);
      if (!Array.isArray(rows)) return;
      const device = deps.isPhone() ? "phone" : "desktop";
      for (const given of rows.slice(0, MAX_ROWS) as (Partial<PageSpeedRow> | null)[]) {
        if (typeof given?.page !== "string" || !/^\/[a-z/:-]*$/.test(given.page) || given.page.length > 120) continue;
        const { page, n, total_ms, worst_ms, slow_n, stuck_n } = given as PageSpeedRow;
        if ([n, total_ms, worst_ms, slow_n, stuck_n].some((v) => !Number.isSafeInteger(v) || v < 0)) continue;
        const key = `${device} ${page}`;
        const row = sums.get(key);
        if (row) {
          row.n += n; row.total_ms += total_ms; row.slow_n += slow_n; row.stuck_n += stuck_n;
          row.worst_ms = Math.max(row.worst_ms, worst_ms);
        } else if (sums.size < MAX_ROWS) sums.set(key, { page, device, n, total_ms, worst_ms, slow_n, stuck_n });
      }
    },

    /** A hidden tab runs slowly: what was being measured is dropped. */
    tabHidden() {
      opening = null;
      stopTimers();
      this.flush(true);
    },

    flush(leaving: boolean) {
      const asked = requests.take();
      if (sums.size === 0 && !asked) return;
      const rows = [...sums.values()];
      sums.clear();
      deps.send(rows, leaving, asked);
    },
  };
}

/**
 * Wires the meter to the real browser. Call once, before the app is drawn, in
 * production only. `pageOf` turns a path into its pattern (/orders/:id) and
 * answers null for pages that are not measured (sign-in, public links).
 *
 * The router calls pushState the moment someone clicks, before the new page is
 * drawn, so the time includes drawing it, and the page's own requests always
 * belong to it. Nothing here may ever stop a click from working.
 */
export function startPageSpeed(o: {
  send: PageSpeedDeps["send"];
  isPhone: () => boolean;
  pageOf: (path: string) => string | null;
  sendEveryMs?: number;
}) {
  const quietly = (run: () => void) => { try { run(); } catch { /* measuring must never disturb the page */ } };
  const speed = createPageSpeed({
    send: (rows, leaving, requests) => quietly(() => o.send(rows, leaving, requests)),
    isPhone: o.isPhone,
    now: () => performance.now(),
    afterPaint: (run) => afterPaintOrWait((f) => requestAnimationFrame(f), (f, ms) => window.setTimeout(f, ms), run),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (timer) => window.clearTimeout(timer as number),
    ownOrigin: location.origin,
  });

  let path = location.pathname;
  const moved = (how: "push" | "replace") => quietly(() => {
    if (location.pathname === path) return;
    path = location.pathname;
    if (how === "push") speed.openPage(o.pageOf(path));
    else speed.renamePage(o.pageOf(path));
  });
  const push = history.pushState, replace = history.replaceState;
  history.pushState = function (...args: Parameters<History["pushState"]>) { push.apply(this, args); moved("push"); };
  history.replaceState = function (...args: Parameters<History["replaceState"]>) { replace.apply(this, args); moved("replace"); };
  window.addEventListener("popstate", () => moved("push"), true);

  document.addEventListener("visibilitychange", () => { if (document.hidden) speed.tabHidden(); });
  window.addEventListener("pagehide", () => speed.tabHidden());
  window.setInterval(() => speed.flush(false), o.sendEveryMs ?? SEND_EVERY_MS);
  if (!document.hidden) quietly(() => speed.openPage(o.pageOf(path), 0));
  else quietly(() => speed.showPage(o.pageOf(path)));
  watchRequestTimes((entry) => quietly(() => speed.noteRequest(entry)));
  return speed;
}
