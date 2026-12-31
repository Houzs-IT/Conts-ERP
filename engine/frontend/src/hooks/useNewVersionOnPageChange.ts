import { useEffect, useRef } from "react";
import { claimVersion, TAB_OLD_AFTER_MS } from "../lib/newVersion";
import { stillTalkingToServer } from "../lib/requestCorrelation";
import { hasUnsavedWork } from "../lib/unsavedWork";

/** Nothing typed, moved, being saved or being fetched for the person would be lost by loading the page again. */
export function canTakeNewVersion(tabAgeMs: number): boolean {
  return tabAgeMs >= TAB_OLD_AFTER_MS
    && !document.hidden
    && !hasUnsavedWork(window.location)
    && !stillTalkingToServer(performance.now());
}

/* No phone screen is stored here (lib/newVersion.ts keepScreen): the new address already names the screen, and the one
   on show is still the last. */
/** A tab left open all day kept the program of that morning, with every bug fixed since. The new one is taken as the person opens another page. */
export function useNewVersionOnPageChange(
  { updateReady, version, pathname, reload = () => { window.location.reload(); } }:
    { updateReady: boolean; version: string | null; pathname: string; reload?: () => void },
): void {
  const latest = useRef({ updateReady, version, reload });
  const shown = useRef(pathname);
  useEffect(() => {
    latest.current = { updateReady, version, reload };
  });
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const { updateReady: ready, version: newer } = latest.current;
    if (ready && newer !== null && canTakeNewVersion(Date.now() - performance.timeOrigin) && claimVersion(newer)) latest.current.reload();
  }, [pathname]);
}
