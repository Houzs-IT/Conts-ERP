// Conts only (not part of Houzs's code): running inside Property OS.
//
// Property OS shows these screens in a frame under its own Supply chain menu. It signs the person in on
// their behalf and hands the session over in the address fragment (never sent to a server, removed at
// once), then tells the frame where to go when a menu item is clicked. Inside the frame this app hides
// its own side menu: Property OS's menu is the one people use.
import { tokenStore, passStore } from "../api/client";
import "./embed.css";
import { isFinanceScreen } from "./financeScreens";

const PARENTS = [
  /^https:\/\/erp\.theconts\.com$/,
  /^https:\/\/erp\.dreamcrafter\.my$/,
  /^https:\/\/([a-z0-9-]+\.)?theconts-os\.pages\.dev$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];
export const trusted = (origin: string) => PARENTS.some((p) => p.test(origin));
const isOwnPath = (path: unknown): path is string => typeof path === "string" && path.startsWith("/") && !path.startsWith("//");

export const CONTS_EMBEDDED: boolean = (() => {
  try { return window.self !== window.top; } catch { return true; }
})();

export const PHONE_DESIGNED = /^\/scm\/(production-orders|draft-delivery)(\/|$)/;

if (CONTS_EMBEDDED) {
  try { document.documentElement.classList.add("conts-embedded"); } catch { /* no document */ }
}

function markArea(): void {
  try {
    const root = document.documentElement;
    if (isFinanceScreen(window.location.pathname)) root.dataset.contsArea = "finance";
    else delete root.dataset.contsArea;
  } catch { /* no document */ }
}

export function consumeContsSignIn(): void {
  const m = /^#conts=([A-Za-z0-9_-]+)$/.exec(window.location.hash);
  if (!m) return;
  try {
    const json = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    const { t, sp, p } = JSON.parse(json) as { t?: string; sp?: string; p?: string };
    if (t) tokenStore.set(t, false);
    if (t && sp) passStore.set(sp, false);
    const path = isOwnPath(p) ? p : "/";
    window.history.replaceState(null, "", path);
  } catch {
    window.history.replaceState(null, "", "/");
  }
}

let parentOrigin = (() => {
  try {
    const o = document.referrer ? new URL(document.referrer).origin : "";
    return trusted(o) ? o : "";
  } catch { return ""; }
})();
const propertyOsOrigin = (): string => (CONTS_EMBEDDED ? parentOrigin : "");
export const publicLinkOrigin = (): string => propertyOsOrigin() || window.location.origin;
const here = () => window.location.pathname + window.location.search;
const tellLocation = () => {
  if (!parentOrigin) return;
  try { window.parent.postMessage({ type: "conts:location", path: here() }, parentOrigin); } catch { /* no parent */ }
};

export function tellSignedOut(): void {
  if (!CONTS_EMBEDDED) return;
  try { window.parent.postMessage({ type: "conts:signed-out" }, "*"); } catch { /* no parent */ }
}

export function openInPropertyOs(path: string): boolean {
  if (!propertyOsOrigin() || !isOwnPath(path)) return false;
  try { window.parent.postMessage({ type: "conts:open", path }, parentOrigin); return true; } catch { return false; }
}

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

const pointed = new Map<HTMLAnchorElement, string>();
const putBack = () => { for (const [a, href] of pointed) a.setAttribute("href", href); pointed.clear(); };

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

export function betaSkinFor(theme: unknown): "night" | "vision" | null {
  if (theme === "dark") return "night";
  if (theme === "light") return "vision";
  return null;
}

export function contsSideFor(side: unknown): "conts" | "dream-crafter" | null {
  return side === "conts" || side === "dream-crafter" ? side : null;
}

export function listenForContsNavigation(): void {
  if (!CONTS_EMBEDDED) return;
  window.addEventListener("message", (e: MessageEvent) => {
    if (!trusted(e.origin)) return;
    parentOrigin = e.origin;
    const parentMessage = e.data as { type?: string; path?: string; theme?: unknown; side?: unknown } | null;
    if (parentMessage?.type === "conts:theme") {
      const skin = betaSkinFor(parentMessage.theme);
      if (skin) document.documentElement.dataset.betaSkin = skin;
      const side = contsSideFor(parentMessage.side);
      if (side) document.documentElement.dataset.contsSide = side;
      return;
    }
    if (parentMessage?.type !== "conts:navigate" || !isOwnPath(parentMessage.path)) return;
    if (parentMessage.path !== here()) window.history.pushState(null, "", parentMessage.path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  document.addEventListener("mousedown", onLinkPress, true);
  document.addEventListener("keydown", putBack, true);
  for (const k of ["pushState", "replaceState"] as const) {
    const move = window.history[k].bind(window.history);
    window.history[k] = (...args: Parameters<History["pushState"]>) => { move(...args); markArea(); tellLocation(); window.dispatchEvent(new Event("conts:moved")); };
  }
  window.addEventListener("popstate", () => { markArea(); tellLocation(); });
  markArea();
  try { window.parent.postMessage({ type: "conts:ready" }, "*"); } catch { /* no parent */ }
  const shown = window.setInterval(() => {
    const main = document.querySelector("main") ?? document.querySelector("#root");
    if (!main || (main.textContent ?? "").trim().length < 20) return;
    window.clearInterval(shown);
    try { window.parent.postMessage({ type: "conts:shown" }, "*"); } catch { /* no parent */ }
  }, 150);
}
