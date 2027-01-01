// What an open page knows about the maintenance switch. Used by the website, its phone app and the supply chain screens.
//
// The page is never reloaded and nothing under the cover is taken away, so typed text stays. For that, every request of
// the page goes through `through` here:
//   - a refusal (header X-System-Upgrade) brings the cover at once;
//   - a refused read waits until the system is open and is asked again, so no screen turns into an error. What a page
//     asks again and again on a clock waits as one request;
//   - a refused save gets its refusal and is never sent again by itself;
//   - saves under way are counted: the cover waits for them, and for what follows them.

import { TESTER_HEADER, UPGRADE_HEADER, UPGRADE_STATUS_PATH, noticeDay, type Dates } from "./words";

export const ASK_MS = 30_000;
/** A save is often several requests, one after the other. */
const QUIET_MS = 1_500;
/** Past the server's own closing nothing new gets through, so the cover waits no longer. */
const CAP_MS = 10_000;
/** Another server may still answer "open" from memory for a moment after one has refused. */
const OPEN_COUNTS_AFTER_MS = 20_000;
const PRESS_MS = 5_000;
/** How long "open again" stays after the cover has gone. */
const REOPENED_MS = 30_000;
const HOUR_MS = 3_600_000;

export interface ScreenStatus {
  state: "open" | "soon" | "closed";
  /** Grows with every change at the hub. Missing while this server is forced open. */
  changedAt?: number | null;
  startsAt: string | null;
  serverClosesAt: string | null;
  expectedEndAt: string | null;
  note: { en: string } | null;
  planned?: Dates | null;
  cancelled?: Dates | null;
  tester: boolean;
}
export interface ScreenView {
  show: "nothing" | "soon" | "cover" | "testing" | "reopened";
  status: ScreenStatus | null;
  /** A press was refused: the cover says so. */
  refused: boolean;
}

export type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface ScreenDeps {
  /** Carries the question for the status. */
  send: Send;
  origin: string;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  visible: () => boolean;
  /** The tester code this page holds, for a frame that cannot keep a cookie; "" for none. */
  pass: () => string;
  /** This page keeps working while the system is closed: no notice, and its requests go as they are. */
  apart?: () => boolean;
  /** A request was refused; `press`: somebody had just pressed something. */
  onRefused?: (press: boolean) => void;
}

const NOTHING: ScreenView = { show: "nothing", status: null, refused: false };
/** Counting pages and errors is nobody's save. */
const NOT_A_SAVE = new Set(["/api/page-speed", "/api/client-errors", "/api/presence/heartbeat"]);

/**
 * The line days ahead, or null. `closed` is what this person last pressed OK on: a plan comes back
 * the next day, in its last hour and with new dates; a cancelled one does not.
 */
export function plannedLine(status: ScreenStatus | null, closed: string | null, now: number): { kind: "planned" | "cancelled"; dates: Dates; key: string } | null {
  const kind = status?.planned ? "planned" : "cancelled";
  const dates = status?.planned ?? status?.cancelled;
  if (!dates || status?.state !== "open") return null;
  const left = Date.parse(dates.startsAt) - now;
  if (left <= 0) return null;
  const key = [kind, dates.startsAt, dates.expectedEndAt, kind === "cancelled" ? "" : left <= HOUR_MS ? "last hour" : noticeDay(now)].join("|");
  return key === closed ? null : { kind, dates, key };
}

export function createScreen(deps: ScreenDeps) {
  let view = NOTHING;
  let status: ScreenStatus | null = null;
  /** Server time minus this device's: a phone with a wrong clock closes at the right moment. */
  let skew = 0;
  let refusedAt = -Infinity;
  /** When this page first heard of the change it now shows. */
  let changeHeardAt = -Infinity;
  let pressRefused = false;
  let saving = 0;
  let savedAt = -Infinity;
  let inputAt = -Infinity;
  let reopenedAt = -Infinity;
  let asking: Promise<void> | null = null;
  let wake: unknown = null;
  const listeners = new Set<() => void>();
  let waiting: (() => void)[] = [];
  /** Reads waiting under the cover. */
  const held = new Map<string, Promise<Response>>();

  const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

  /** Draws the state as it is now, and comes back when it changes by time alone. */
  function update(): void {
    const now = deps.now();
    const serverNow = now + skew;
    let show: ScreenView["show"] = "nothing";
    let again = Infinity;
    if (deps.apart?.()) show = "nothing";
    else if (status?.tester && status.state !== "open") show = status.state === "closed" || serverNow >= at(status.startsAt) ? "testing" : "soon";
    else if (status?.state === "closed" || refusedAt > -Infinity) show = "cover";
    else if (status?.state === "soon") {
      const left = at(status.startsAt) - serverNow;
      const quiet = saving ? QUIET_MS : savedAt + QUIET_MS - now;
      if (left > 0) {
        show = "soon";
        again = left;
      } else if (quiet > 0 && view.show !== "cover" && serverNow < at(status.serverClosesAt) + CAP_MS) {
        show = "soon";
        again = Math.min(quiet, 500);
      } else show = "cover";
    }
    if (show === "nothing" && view.show === "cover") reopenedAt = now;
    if (show === "nothing" && now < reopenedAt + REOPENED_MS) {
      show = "reopened";
      again = reopenedAt + REOPENED_MS - now;
    }
    if (wake !== null) deps.clearTimer(wake);
    wake = again === Infinity ? null : deps.setTimer(update, Math.min(again, 60_000) + 20);
    if (show !== "cover") {
      pressRefused = false;
      const go = waiting;
      waiting = [];
      go.forEach((run) => run());
    }
    const refused = show === "cover" && pressRefused;
    if (show === view.show && refused === view.refused && JSON.stringify(status) === JSON.stringify(view.status)) return;
    view = { show, status, refused };
    listeners.forEach((l) => l());
  }

  /** Asks this system's own status address. No answer changes nothing. */
  async function askOnce(tried?: string): Promise<ScreenStatus | null> {
    const pass = tried ?? deps.pass();
    const askedAt = deps.now();
    try {
      const res = await deps.send(UPGRADE_STATUS_PATH, { cache: "no-store", credentials: "same-origin", headers: pass ? { [TESTER_HEADER]: pass } : {} });
      if (!res.ok) return null;
      const said = (await res.json()) as ScreenStatus & { now?: string };
      if (!["open", "soon", "closed"].includes(said.state)) return null;
      if (tried && !said.tester) return said;
      if (said.state === "open" && askedAt < refusedAt + OPEN_COUNTS_AFTER_MS) return said;
      // The same for a server that has not heard of the closing yet: it must not lift the cover of one that has.
      const known = status?.changedAt ?? 0;
      if (said.state === "open" && said.changedAt != null && said.changedAt < known && askedAt < changeHeardAt + OPEN_COUNTS_AFTER_MS) return said;
      if (said.changedAt !== status?.changedAt) changeHeardAt = askedAt;
      if (said.now) skew = at(said.now) - (askedAt + deps.now()) / 2;
      if (said.state === "open" || said.tester) refusedAt = -Infinity;
      const { state, changedAt, startsAt, serverClosesAt, expectedEndAt, note, planned, cancelled, tester } = said;
      status = { state, changedAt, startsAt, serverClosesAt, expectedEndAt, note, planned, cancelled, tester };
      update();
      return said;
    } catch {
      return null;
    }
  }
  const ask = (): Promise<void> => (asking ??= askOnce().then(() => void (asking = null)));

  function onRefusal(press: boolean): void {
    const first = refusedAt === -Infinity;
    refusedAt = deps.now();
    if (press) pressRefused = true;
    if (status?.tester) status = { ...status, tester: false }; // the pass has ended
    update();
    deps.onRefused?.(press);
    if (first) void ask();
  }

  const reopened = () => new Promise<void>((done) => (view.show === "cover" ? waiting.push(done) : done()));

  /** The request with the tester code, for a page that holds one. */
  const send = (own: Send, input: RequestInfo | URL, init: RequestInit | undefined, headers: Headers) => {
    const pass = deps.pass();
    if (!pass) return own(input, init);
    headers.set(TESTER_HEADER, pass);
    return own(input, { ...init, headers });
  };

  /** `refused` is an answer that came before this code had loaded. */
  const through = async (own: Send, input: RequestInfo | URL, init?: RequestInit, refused?: Response): Promise<Response> => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, deps.origin);
    if (url.origin !== deps.origin || !url.pathname.startsWith("/api/") || url.pathname === UPGRADE_STATUS_PATH) return own(input, init);
    if (deps.apart?.()) return refused ?? own(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const read = method === "GET" || method === "HEAD";
    const save = !read && !NOT_A_SAVE.has(url.pathname);
    const press = save && deps.now() - inputAt < PRESS_MS;
    const same = read ? [method, url, ...[...headers].filter(([name]) => name !== "x-request-id").map(String)].join("\n") : "";
    const already = view.show === "cover" ? held.get(same) : undefined;
    if (already) return (await already).clone();
    if (save) saving++;
    try {
      let res = refused ?? (await send(own, input, init, headers));
      if (res.headers.get(UPGRADE_HEADER) !== "closed") return res;
      onRefusal(press);
      if (!read) return res;
      const wait = async (): Promise<Response> => {
        while (res.headers.get(UPGRADE_HEADER) === "closed") {
          await reopened();
          await new Promise<void>((done) => deps.setTimer(done, 500));
          // Its own time limit ran out under the cover.
          res = await send(own, input instanceof Request ? new Request(input, { signal: null }) : input, { ...init, signal: null }, headers);
          if (res.headers.get(UPGRADE_HEADER) === "closed") onRefusal(false);
        }
        // Marked, so that the wait is not reported as a slow request.
        const marked = new Headers(res.headers);
        marked.set(UPGRADE_HEADER, "reopened");
        return new Response([204, 205, 304].includes(res.status) ? null : res.body, { status: res.status, statusText: res.statusText, headers: marked });
      };
      let answer = held.get(same);
      if (!answer) {
        answer = wait().finally(() => held.delete(same));
        held.set(same, answer);
      }
      return (await answer).clone();
    } finally {
      if (save) {
        saving--;
        savedAt = deps.now();
      }
    }
  };

  return {
    through,
    ask,
    update,
    view: () => view,
    serverNow: () => deps.now() + skew,
    /** The supply chain frame inside this page was refused. */
    told: async (press: boolean) => {
      await ask();
      if (press && view.show === "cover") {
        pressRefused = true;
        update();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Not under the cover: typing a tester code there is no press that was refused. */
    noteInput: () => {
      if (view.show !== "cover") inputAt = deps.now();
    },
    /** Asked on the clock: every 30 seconds while somebody can see the page. */
    tick: () => {
      if (deps.visible()) void ask();
    },
    /** "yes" keeps the pass in a cookie for this browser session; the caller's sign-in is untouched. */
    async tryPass(pass: string, keep: (pass: string) => void): Promise<"yes" | "no" | "no-answer"> {
      if (!/^[\x21-\x7e]{1,200}$/.test(pass)) return "no";
      const said = await askOnce(pass);
      if (!said) return "no-answer";
      if (!said.tester) return said.state === "open" ? "yes" : "no";
      keep(pass);
      return "yes";
    },
  };
}

export type Screen = ReturnType<typeof createScreen>;
