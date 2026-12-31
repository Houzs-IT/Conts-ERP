/** What this tab has asked the server and not had an answer to. A tab takes a new version only when nothing is out
 *  (UpdateNotice.tsx): a save cut off half way, or a report being made, would be lost. */
const out = new Set<{ since: number; isSave: boolean }>();
let lastSaveEndedAt = -Infinity;
let lastGoodSaveStartedAt = -Infinity;

/** The next page asks its first questions as it opens; anything asked before that was for the page just left. */
const ASKED_BY_THE_NEXT_PAGE_MS = 1_000;
/** One save often starts another: the record, then its photos. */
const AFTER_A_SAVE_MS = 10_000;

/** Counts one request. Call the answer when it is over, saying whether the server took it. */
export function sentOff(isSave: boolean, now: () => number = () => performance.now()): (ok: boolean) => void {
  const request = { since: now(), isSave };
  out.add(request);
  return ok => {
    out.delete(request);
    if (!isSave) return;
    lastSaveEndedAt = now();
    if (ok) lastGoodSaveStartedAt = Math.max(lastGoodSaveStartedAt, request.since);
  };
}

export function stillTalkingToServer(now: number): boolean {
  if (now - lastSaveEndedAt < AFTER_A_SAVE_MS) return true;
  return [...out].some(({ since, isSave }) => isSave || now - since > ASKED_BY_THE_NEXT_PAGE_MS);
}

/** A save that started at `since` or later has succeeded. */
export const savedSince = (since: number): boolean => lastGoodSaveStartedAt >= since;

/** How long ago the last save ended: 0 while one is on its way, Infinity when there has been none. */
export function sinceSave(now: number): number {
  return [...out].some(({ isSave }) => isSave) ? 0 : now - lastSaveEndedAt;
}

/** A save on its way, or one that ended a moment ago and may have started another. */
export const savingNow = (now: number): boolean => sinceSave(now) < AFTER_A_SAVE_MS;

/** Releases come many times a day: a tab takes a new one at most this often by itself. */
export const TAB_OLD_AFTER_MS = 2 * 60 * 60_000;

/** True when loading the page again would cost the person nothing. `frameOpen`: the supply chain screens stay loaded
 *  behind the other pages with whatever was typed in them, and take a new version by themselves. */
export function canTakeNewVersion(tab: { ageMs: number; now: number; pathname: string; unsaved: boolean; frameOpen: boolean; hidden: boolean }): boolean {
  return tab.ageMs >= TAB_OLD_AFTER_MS && !tab.unsaved && !tab.frameOpen && !tab.hidden
    && !/\/(new|edit)(\/|$)/.test(tab.pathname) && !stillTalkingToServer(tab.now);
}
