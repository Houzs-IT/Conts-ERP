import { useEffect, useSyncExternalStore } from "react";
import { isBeingEdited, watchEdits } from "./editInProgress";

/* `lg` in Tailwind, which NewVersionBanner's offset leans on. */
const BREAKPOINT = 1024;

/** True on phone / tablet-portrait — on TOUCH DEVICES only. A desktop/laptop
 *  (fine primary pointer, non-mobile UA) stays on the PC version at ANY window
 *  size (owner 2026-07-31: shrinking/snapping the window must not flip the UI
 *  to mobile). Phones/tablets choose by width (portrait = mobile, wide
 *  landscape = desktop). ONE decision is shared by every caller, and folding,
 *  unfolding or rotating does not change it while something is being edited
 *  (editInProgress.ts): swapping one tree for the other drops it. It is looked
 *  at again on the next resize or navigation.
 *  A width of 0 is a frame that is not on screen (Property OS keeps this app's
 *  frame alive and hidden): nothing is decided from it.
 *  Override on a desktop browser to preview the mobile app: add `?mobile=1` to
 *  the URL (or `?mobile=0` to force desktop). The choice sticks for the session. */
export function useIsMobile(): boolean {
  const forced = readForcedOverride();
  const tree = useSyncExternalStore(subscribe, snapshot, () => false);
  return forced ?? tree;
}

/** null until the page has had a real width. */
let decided: boolean | null = null;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

/** What the window asks for now, or null when there is nothing to go by. */
function wanted(): boolean | null {
  if (typeof window === "undefined" || !isTouchDevice()) return false;
  if (window.innerWidth <= 0 || document.visibilityState === "hidden") return null;
  return window.innerWidth < BREAKPOINT;
}

function snapshot(): boolean {
  decided ??= wanted();
  return decided ?? false;
}

function reconsider(): void {
  const next = wanted();
  if (next === null || next === decided) return;
  if (decided !== null && isBeingEdited()) return;
  decided = next;
  listeners.forEach((l) => l());
}

function watch(): () => void {
  if (!isTouchDevice()) return () => {};
  const stopEdits = watchEdits();
  // After the page that is being left has gone, so what was typed on it no longer counts.
  const moved = () => window.setTimeout(reconsider, 0);
  window.addEventListener("resize", reconsider);
  window.addEventListener("popstate", moved);
  window.addEventListener("conts:moved", moved);
  document.addEventListener("visibilitychange", reconsider);
  return () => {
    stopEdits();
    window.removeEventListener("resize", reconsider);
    window.removeEventListener("popstate", moved);
    window.removeEventListener("conts:moved", moved);
    document.removeEventListener("visibilitychange", reconsider);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stopWatching ??= watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
    decided = null;
  };
}

let shellShown = false;
const shellListeners = new Set<() => void>();
function setShellShown(shown: boolean): void {
  if (shown === shellShown) return;
  shellShown = shown;
  shellListeners.forEach((l) => l());
}

/** AuthGate says whether the phone shell (with its tab bar) is what it renders. */
export function useShowsPhoneShell(shown: boolean): void {
  useEffect(() => {
    setShellShown(shown);
    return () => setShellShown(false);
  }, [shown]);
}

export function usePhoneShellShown(): boolean {
  return useSyncExternalStore(
    (l) => {
      shellListeners.add(l);
      return () => shellListeners.delete(l);
    },
    () => shellShown,
    () => false,
  );
}

/** Phone/tablet detection: primary pointer is coarse (touch), or a mobile UA.
 *  A touchscreen Windows laptop keeps a FINE primary pointer (trackpad/mouse),
 *  so it counts as PC; an iPad in desktop-mode Safari masquerades as a Mac in
 *  the UA but its coarse pointer still marks it as a touch device. */
function isTouchDevice(): boolean {
  try {
    return (
      window.matchMedia("(pointer: coarse)").matches ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    );
  } catch {
    return false;
  }
}

function readForcedOverride(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search).get("mobile");
    // sessionStorage, NOT localStorage -- the preview override must die with
    // the tab. The old localStorage flag stuck FOREVER: a one-time ?mobile=1
    // preview left the owner's desktop permanently on the phone UI. Also
    // clear any legacy sticky flag.
    localStorage.removeItem("hz_force_mobile");
    if (q === "1") sessionStorage.setItem("hz_force_mobile", "1");
    else if (q === "0") sessionStorage.removeItem("hz_force_mobile");
    if (sessionStorage.getItem("hz_force_mobile") === "1") return true;
    if (q === "0") return false;
    return null;
  } catch {
    return null;
  }
}
