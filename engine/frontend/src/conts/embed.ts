// Conts only (not part of Houzs's code): running inside Property OS.
//
// Property OS shows these screens in a frame under its own Supply chain menu. It signs the person in on
// their behalf and hands the session over in the address fragment (never sent to a server, removed at
// once), then tells the frame where to go when a menu item is clicked. Inside the frame this app hides
// its own side menu: Property OS's menu is the one people use.
import { tokenStore, passStore } from "../api/client";
import "./embed.css";
import { clearQuerySnapshots } from "../lib/query-persist";
import { isFinanceScreen } from "./financeScreens";
import { startPhoneFiles } from "./phoneFiles";
import { takeTesterPass } from "./system-upgrade/start";
import { requestTimes, startFrameTimings } from "./pageTiming";

/** Pages allowed to hold this app in a frame and steer it. */
const PARENTS = [
  /^https:\/\/erp\.theconts\.com$/,
  // Dream Crafter's own address for the same app (CONTS-0082).
  /^https:\/\/erp\.dreamcrafter\.my$/,
  /^https:\/\/([a-z0-9-]+\.)?theconts-os\.pages\.dev$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];
export const trusted = (origin: string) => PARENTS.some((p) => p.test(origin));
const isOwnPath = (path: unknown): path is string => typeof path === "string" && path.startsWith("/") && !path.startsWith("//");

export const CONTS_EMBEDDED: boolean = (() => {
  try { return window.self !== window.top; } catch { return true; }
})();

/** The screens with a phone design of their own (owner, 7 Nov 2026): inside Property OS these use it, every other screen
 *  stays the one fitted layout (owner, 16 Oct 2026). */
export const PHONE_DESIGNED = /^\/scm\/(production-orders|draft-delivery)(\/|$)/;

// Inside the frame this app's own top bars are not drawn (Layout.tsx); embed.css keys off this class.
if (CONTS_EMBEDDED) {
  try { document.documentElement.classList.add("conts-embedded"); } catch { /* no document */ }
}

/** Marks a Finance screen on <html> (data-conts-area="finance"), so embed.css gives it The Conts's plain canvas. */
function markArea(): void {
  try {
    const root = document.documentElement;
    if (isFinanceScreen(window.location.pathname)) root.dataset.contsArea = "finance";
    else delete root.dataset.contsArea;
  } catch { /* no document */ }
}

/** Takes the hand-over from the address fragment: #conts=<base64url of {t, sp?, p}>. */
export function consumeContsSignIn(): void {
  const m = /^#conts=([A-Za-z0-9_-]+)$/.exec(window.location.hash);
  if (!m) return;
  try {
    const json = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    const { t, sp, p } = JSON.parse(json) as { t?: string; sp?: string; p?: string };
    // Session storage: the hand-over is repeated on every visit, so nothing needs to outlive the tab.
    if (t) tokenStore.set(t, false);
    if (t && sp) passStore.set(sp, false);
    const path = isOwnPath(p) ? p : "/";
    window.history.replaceState(null, "", path);
    // Not after the sign-in check: New PO sat on grey boxes while its files waited for it (24 Dec 2026).
    void import("../lib/prefetch-routes").then((m) => m.loadOpeningPage(path)).catch(() => {});
    if (t && path.startsWith("/scm/sales-orders")) void import("./openingRequests").then((m) => m.startOpeningRequest(path)).catch(() => {});
    if (t && /^\/renovation\/projects(\?|$)/.test(path)) void import("./openingProjects").then((m) => m.startOpeningProjects()).catch(() => {});
  } catch {
    window.history.replaceState(null, "", "/");
  }
}

/** The Property OS page holding the frame, once known: the only page told where the frame is, since the
 *  address can name a record. */
let parentOrigin = (() => {
  try {
    const o = document.referrer ? new URL(document.referrer).origin : "";
    return trusted(o) ? o : "";
  } catch { return ""; }
})();
const propertyOsOrigin = (): string => (CONTS_EMBEDDED ? parentOrigin : "");
/** The store review copy's screens (functions/_middleware.ts marks its pages when the site has DEMO_COPY set). */
const isDemoCopy = (): boolean => typeof document !== "undefined" && document.querySelector('meta[name="conts-demo-copy"]') !== null;
/** The origin of a link that is printed or sent. In the review copy it is the copy's own: the main site would send the
 *  link to the live screens, which do not hold the copy's documents. */
export const publicLinkOrigin = (): string => (isDemoCopy() ? "" : propertyOsOrigin()) || window.location.origin;
const here = () => window.location.pathname + window.location.search;
const tellLocation = () => {
  if (!parentOrigin) return;
  try { window.parent.postMessage({ type: "conts:location", path: here() }, parentOrigin); } catch { /* no parent */ }
};

/** Tells Property OS the record on screen was not found ({ type: "conts:missing", path }), so it forgets it as the
 *  place its menu was left (experience walk W8-42). */
export function tellMissing(): void {
  if (!parentOrigin) return;
  try { window.parent.postMessage({ type: "conts:missing", path: here() }, parentOrigin); } catch { /* no parent */ }
}

/** Property OS's cover says it when a press in this frame was refused during maintenance. */
export function tellRefused(press: boolean): void {
  if (!propertyOsOrigin()) return;
  try { window.parent.postMessage({ type: "conts:maintenance", press }, parentOrigin); } catch { /* no parent */ }
}

export function tellSignedOut(): void {
  if (!CONTS_EMBEDDED) return;
  try { window.parent.postMessage({ type: "conts:signed-out" }, "*"); } catch { /* no parent */ }
}

/** Opens a Property OS screen from inside the frame: { type: "conts:open", path } asks the Property OS page holding the
 *  frame to go there (chew, 4 Dec 2026: from Maintenance spend, "我也要可以点开task"). Property OS opens only the
 *  addresses it allows (its scmEngine.ts openablePath), as a new page, so Back comes back here. False when this app is
 *  not inside Property OS. */
export function openInPropertyOs(path: string): boolean {
  if (!propertyOsOrigin() || !isOwnPath(path)) return false;
  try { window.parent.postMessage({ type: "conts:open", path }, parentOrigin); return true; } catch { return false; }
}

/** The address for a NEW TAB showing an engine screen (finance, 14 Dec 2026: an AP invoice opened from a new AP payment
 *  showed the sign-in page). Inside Property OS this app lives in a frame on its own address, signed in by Property OS
 *  for that frame only: a new tab on the frame's address has no session. So inside Property OS the tab opens Property
 *  OS's own page for the screen, `<menu>?engine=<engine path>` (Property OS App.tsx), where the person is signed in and
 *  the frame is handed the session. `menu` is the Property OS menu item the screen sits under. On its own (not in a
 *  frame) the engine path is the address, as before. */
export function newTabAddress(enginePath: string, menu: string): string {
  if (!propertyOsOrigin() || !isOwnPath(enginePath)) return enginePath;
  return `${parentOrigin}${menu}?engine=${encodeURIComponent(enginePath)}`;
}

/** Where a link inside the frame goes when it is opened in a NEW TAB (finance, 14 Dec 2026: a sales order opened in a
 *  new tab from Bank statements showed the sign-in page). The frame is signed in by Property OS for itself only, so a new
 *  tab on this app's own address has no session: it goes to Property OS's /engine?path=<screen> instead (Property OS
 *  App.tsx ToEngineScreen), which opens the screen under its menu item, signed in. null for a link that is not one of this
 *  app's screens (another site, a file) or when no trusted Property OS page holds the frame. */
export function newTabHref(href: string): string | null {
  if (!propertyOsOrigin()) return null;
  try {
    const u = new URL(href, window.location.href);
    if (u.origin !== window.location.origin || !isOwnPath(u.pathname)) return null;
    return `${parentOrigin}/engine?path=${encodeURIComponent(u.pathname + u.search)}`;
  } catch { return null; }
}

/** The links pointed at Property OS for a new tab, with their own address, put back on the next plain click. */
const pointed = new Map<HTMLAnchorElement, string>();
const putBack = () => { for (const [a, href] of pointed) a.setAttribute("href", href); pointed.clear(); };

/** Points a link at Property OS just before it can be opened in a new tab: a right click (Open link in new tab), a
 *  middle click, Ctrl / Cmd / Shift + click, or a link that opens a new tab itself. A plain click inside the frame
 *  is left alone and moves the frame as before. */
export function onLinkPress(e: MouseEvent): void {
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  const newTab = e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || (a instanceof HTMLAnchorElement && a.target === "_blank");
  if (!newTab) { putBack(); return; }
  if (!(a instanceof HTMLAnchorElement) || a.hasAttribute("download")) return;
  const own = pointed.get(a) ?? a.getAttribute("href") ?? "";
  const to = newTabHref(own);
  if (!to) return;
  pointed.set(a, own);
  a.setAttribute("href", to);
}

/** The Dream Crafter screens' look for the theme Property OS is in: its dark theme is the "night" skin, anything else
 *  the light "vision" one. null when the message is not a theme the ERP can send. */
export function betaSkinFor(theme: unknown): "night" | "vision" | null {
  if (theme === "dark") return "night";
  if (theme === "light") return "vision";
  return null;
}

export function contsSideFor(side: unknown): "conts" | "dream-crafter" | null {
  return side === "conts" || side === "dream-crafter" ? side : null;
}

/** Follows Property OS's menu: { type: "conts:navigate", path } moves this app without reloading it, and
 *  { type: "conts:theme", theme: "light" | "dark" } sets the Beta screens' look.
 *  Tells Property OS where it is after every move ({ type: "conts:location", path }), so its menu follows links
 *  inside these screens. */
export function listenForContsNavigation(): void {
  if (!CONTS_EMBEDDED) return;
  window.addEventListener("message", (e: MessageEvent) => {
    if (!trusted(e.origin)) return;
    parentOrigin = e.origin;
    const parentMessage = e.data as { type?: string; path?: string; theme?: unknown; side?: unknown; app?: unknown; pass?: unknown } | null;
    // Property OS's light or dark theme: the Beta screens read it as data-beta-skin on <html> (renovationBetaTheme.ts).
    // Opened on its own this app never hears it, so it stays light.
    if (parentMessage?.type === "conts:theme") {
      // Property OS is the phone app: files and printing go through it (phoneFiles.ts).
      if (parentMessage.app === true) startPhoneFiles((m) => window.parent.postMessage(m, parentOrigin));
      const skin = betaSkinFor(parentMessage.theme);
      if (skin) document.documentElement.dataset.betaSkin = skin;
      const side = contsSideFor(parentMessage.side);
      if (side) document.documentElement.dataset.contsSide = side;
      return;
    }
    // Somebody tests during maintenance: their code opens this frame as it opened Property OS.
    if (parentMessage?.type === "conts:tester") {
      if (typeof parentMessage.pass === "string") takeTesterPass(parentMessage.pass);
      return;
    }
    // Asked for by hand, when someone looks into a slow screen: this app's own requests cannot be timed from outside it.
    if (parentMessage?.type === "conts:request-times") {
      window.parent.postMessage({ type: "conts:request-times", now: Math.round(performance.now()), requests: requestTimes() }, parentOrigin);
      return;
    }
    // Property OS signed out: this frame's own sign-in and kept copies go too, before the next person signs in.
    if (parentMessage?.type === "conts:sign-out") {
      tokenStore.clear();
      clearQuerySnapshots();
      window.parent.postMessage({ type: "conts:cleared" }, parentOrigin);
      return;
    }
    if (parentMessage?.type !== "conts:navigate" || !isOwnPath(parentMessage.path)) return;
    if (parentMessage.path !== here()) window.history.pushState(null, "", parentMessage.path);
    // Also on the same address: the phone screens keep the open record out of the address, so this takes them
    // back to the menu item's own screen.
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  // A link opened in a new tab opens through Property OS, signed in (newTabHref).
  document.addEventListener("mousedown", onLinkPress, true);
  document.addEventListener("keydown", putBack, true);
  // The router moves with pushState / replaceState, which raise no event of their own.
  for (const k of ["pushState", "replaceState"] as const) {
    const move = window.history[k].bind(window.history);
    window.history[k] = (...args: Parameters<History["pushState"]>) => { move(...args); markArea(); tellLocation(); window.dispatchEvent(new Event("conts:moved")); };
  }
  window.addEventListener("popstate", () => { markArea(); tellLocation(); });
  markArea();
  startFrameTimings((rows, _leaving, requests) => { if (parentOrigin) window.parent.postMessage({ type: "conts:page-speed", rows, requests }, parentOrigin); });
  // Lets Property OS know the frame is ready to be steered, and when the session has ended.
  try { window.parent.postMessage({ type: "conts:ready" }, "*"); } catch { /* no parent */ }
  // And when a screen is on view: until then the frame is blank while it signs in and loads, so Property OS keeps
  // its own loading message up.
  const shown = window.setInterval(() => {
    const main = document.querySelector("main") ?? document.querySelector("#root");
    if (!main || (main.textContent ?? "").trim().length < 20) return;
    window.clearInterval(shown);
    try { window.parent.postMessage({ type: "conts:shown" }, "*"); } catch { /* no parent */ }
  }, 150);
}
