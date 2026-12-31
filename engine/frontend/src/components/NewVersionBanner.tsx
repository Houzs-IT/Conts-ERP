import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { useVersionCheck } from "../hooks/useVersionCheck";
import { useNewVersionOnPageChange } from "../hooks/useNewVersionOnPageChange";
import { useDialogOptional } from "../hooks/useDialog";
import { beforeQuestion, forgetScreenActions, keepScreen, REMIND_AFTER_MS, watchQuietMoments, wouldLoseWork } from "../lib/newVersion";
import { chunkFailureSnapshot, subscribeChunkFailure } from "../lib/staleBuild";
import { runBeforeManualReload } from "../lib/beforeManualReload";
import { usePhoneShellShown } from "../mobile/useIsMobile";

/** The phone screens are fixed to the window, so they are told how tall the bar in the page
 *  above them is (index.css); a floating one takes no room. */
function measureBar(bar: HTMLDivElement | null) {
  if (!bar) return;
  const tell = () => document.documentElement.style.setProperty(
    "--update-bar-h", `${getComputedStyle(bar).position === "fixed" ? 0 : bar.offsetHeight}px`);
  tell();
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(tell);
  watch?.observe(bar);
  window.addEventListener("resize", tell);
  return () => {
    watch?.disconnect();
    window.removeEventListener("resize", tell);
    document.documentElement.style.removeProperty("--update-bar-h");
  };
}

/**
 * NewVersionBanner — a non-blocking "this tab is behind the deploy" prompt.
 *
 * It has TWO triggers, and they are not the same event:
 *   • useVersionCheck — a poll noticed a newer build is live. Nothing has broken
 *     yet; this is the pre-warning.
 *   • lib/staleBuild — a dynamic import ALREADY failed. Something the operator
 *     clicked did not work, and every one of the 55 `await import()` handlers
 *     (print a PO, export a grid) fails silently into a toast with no way out
 *     but this. See that file's header for why one listener covers all of them.
 * The second one gets stronger copy, because the operator is not being offered
 * an upgrade — they are being told why the button they pressed did nothing.
 *
 * MOUNTED ONCE, in main.tsx's RootApp, NOT in App.tsx. AuthGate renders
 * MobileApp INSTEAD of App, so a mount inside App() reached the desktop shell
 * only and every mobile screen got no warning at all — half the product, and the
 * half used in the field. Mounting beside AuthGate covers both surfaces from one
 * site. It stays OUTSIDE the public surfaces (survey, portal, reset) on purpose:
 * those are single-screen flows, and there is no reason to poll on them.
 *
 * A tab open for two hours takes a new version by itself, only when nothing would be
 * lost: as another page opens (hooks/useNewVersionOnPageChange.ts), as the person
 * comes back after two minutes away, or after ten quiet minutes (lib/newVersion.ts).
 * And a PRINT that failed on a missing file (lib/chunkActionRecovery.ts; when it
 * declines, this banner is what the operator gets, and its button reopens that
 * print after the reload). Clicking enters a brief loading
 * state (spinning icon) so a double-click can't fire two reloads.
 *
 * useLocation is read HERE and not in App(): App creates the element tree for
 * 137 lazy routes on every render, and subscribing it to the location would
 * re-run all of that on every navigation. This banner is a leaf, so the
 * subscription costs one re-render of one pill. On mobile the pathname never
 * changes (MobileApp holds `tab`/`screen` in useState and deliberately keeps
 * them out of the URL), so there the navigation check simply never fires and the
 * 60s poll is the whole mechanism — which is what it was everywhere before.
 */
export function NewVersionBanner() {
  // Whether the tab bar is on screen, which after a fold or rotate is not what the width says.
  const phoneShell = usePhoneShellShown();
  const { pathname } = useLocation();
  const { updateReady, version } = useVersionCheck({ routeKey: pathname });
  useNewVersionOnPageChange({ updateReady, version, pathname });
  useEffect(() => forgetScreenActions(), [pathname]);
  const newer = useRef(version);
  const quiet = useRef<{ arrived: () => void } | null>(null);
  useEffect(() => {
    const watch = watchQuietMoments({
      newer: () => newer.current,
      ageMs: () => Date.now() - performance.timeOrigin,
      reload: () => {
        keepScreen();
        window.location.reload();
      },
    });
    quiet.current = watch;
    return watch.stop;
  }, []);
  useEffect(() => {
    newer.current = version;
    if (version) quiet.current?.arrived();
  }, [version]);
  const dialog = useDialogOptional();
  // "Later" hides it for a while, not for good: an old tab would otherwise stay old all day.
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!later) return;
    const t = window.setTimeout(() => setLater(false), REMIND_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [later]);
  const chunkFailed = useSyncExternalStore(
    subscribeChunkFailure,
    chunkFailureSnapshot,
    chunkFailureSnapshot,
  );
  // "Later" was pressed on the message shown then: a failed action that comes afterwards is told again.
  useEffect(() => {
    if (chunkFailed) setLater(false);
  }, [chunkFailed]);
  const [reloading, setReloading] = useState(false);
  const shown = (updateReady || chunkFailed) && !later;
  // Inside Property OS it has a bar of its own: told about this one, it draws only one.
  useEffect(() => {
    if (window.parent !== window) window.parent.postMessage({ type: "conts:update-bar", shown }, "*");
  }, [shown]);
  if (!shown) return null;

  const reload = async () => {
    if (wouldLoseWork() && dialog) {
      const answered = beforeQuestion();
      const yes = await dialog.confirm({
        title: "Refresh now?",
        message: "What you have not saved will be lost.",
        confirmLabel: "Refresh now",
        cancelLabel: "Keep working",
      });
      answered();
      if (!yes) return;
    }
    setReloading(true);
    if (chunkFailed) runBeforeManualReload();
    keepScreen();
    window.location.reload();
  };

  return (
    <div
      ref={measureBar}
      /* Below `lg`, and at any width while the phone shell is on screen (after a fold or
         rotate that is not what the width says), the bar is part of the page, at the top
         (index.css), so it covers no button. On a wide window it floats at the bottom. */
      className={`flex shrink-0 items-center gap-3 bg-ink px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+10px)] text-[12.5px] text-white ${phoneShell ? "" : "lg:fixed lg:z-[100] lg:bottom-6 lg:left-1/2 lg:w-auto lg:max-w-[calc(100vw-1.5rem)] lg:-translate-x-1/2 lg:rounded-full lg:py-2.5 lg:pl-[18px] lg:pr-3 lg:shadow-slab"}`}
      role="status"
      aria-live="polite"
      data-new-version=""
    >
      {/* breathing petrol dot */}
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
      </span>
      <span className="min-w-0 flex-1 leading-snug">
        {chunkFailed ? "This tab is on an older version" : "A newer version is ready."}
        <span className="ml-1.5 text-white/75">
          {chunkFailed ? "· refresh to finish that action" : "It will load by itself when you are free."}
        </span>
      </span>
      <button
        type="button"
        onClick={() => void reload()}
        disabled={reloading}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-[11px] font-bold text-white hover:bg-primary-ink disabled:opacity-80"
      >
        <RefreshCw size={14} strokeWidth={2} className={reloading ? "animate-spin" : ""} />
        {reloading ? "Refreshing…" : "Refresh now"}
      </button>
      <button
        type="button"
        onClick={() => setLater(true)}
        className="shrink-0 rounded-full px-1.5 py-1.5 text-[11px] text-white/75 hover:text-white"
      >
        Later
      </button>
    </div>
  );
}
