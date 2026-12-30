// Conts only (not part of Houzs's code): how long the supply chain screens take to open, for the IT Hub's Slow pages.
//
// Inside Property OS only. Each screen is timed here, where its requests and its code are, and the sums go up to the
// page holding the frame ({ type: "conts:page-speed", rows, requests }), which adds them to its own and sends them. That page
// drops them where nothing is timed (local development, staging, a preview).
import { lazy, type ComponentType } from "react";
import { startPageSpeed, type PageSpeedDeps } from "./page-speed";
import { countForTheScreen, isSideRequest } from "../lib/sideRequests";

/** Often, so little is lost when the tab closes: a frame going away cannot be sure its last message arrives. */
const HAND_UP_EVERY_MS = 10_000;

let meter: ReturnType<typeof startPageSpeed> | null = null;

/** An address as its page pattern: only plain lowercase words stay, so a document number, an id or a SKU code never
 *  leaves this app. */
export const pageOf = (path: string): string =>
  "/" + path.split("/").filter(Boolean).map((part) => (/^[a-z]+(-[a-z]+)*$/.test(part) ? part : ":id")).join("/");

export function startFrameTimings(handUp: PageSpeedDeps["send"]): void {
  if (meter) return;
  // The page holding the frame knows the device and puts it in.
  try { meter = startPageSpeed({ send: handUp, isPhone: () => false, pageOf, sendEveryMs: HAND_UP_EVERY_MS }); } catch { /* measuring must never disturb the page */ }
  // The browser keeps 250 requests, and one opening with its files is more than that: the later ones were lost.
  try { performance.setResourceTimingBufferSize(1000); } catch { /* an old browser */ }
}

/** Call before a request goes out; call the returned function when it is answered or failed. */
export function requestStarted(): () => void {
  if (isSideRequest()) return () => {};
  const answered = countForTheScreen();
  const measured = meter?.requestStarted();
  return () => { answered(); measured?.(); };
}

/**
 * React's `lazy()`, with the download of a screen's own code counted in the screen's time. Without it a screen whose
 * code took four seconds to arrive was written down as opened in milliseconds, and its own requests were not counted.
 */
// `ComponentType<any>` is React's own bound for lazy(). Anything narrower refuses a screen that takes props.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => {
    const answered = requestStarted();
    return load().finally(answered);
  });
}

export type RequestTime = { path: string; at: number; ms: number; server: string };

/** The latest requests of this frame, for finding out what a slow screen waited for: address pattern, when it started
 *  and how long it took (ms), and the server's own timings. Never a record number, a search text or a token. */
export function requestTimes(most = 400): RequestTime[] {
  const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  return entries.slice(-most).map((entry) => ({
    path: pageOf(new URL(entry.name, window.location.href).pathname),
    at: Math.round(entry.startTime),
    ms: Math.round(entry.duration),
    server: entry.serverTiming.map((part) => `${part.name} ${Math.round(part.duration)}`).join(", "),
  }));
}
