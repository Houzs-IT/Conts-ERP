/* A new version is loaded by itself while the person stays on the page: as they come back after a while away, or after
   a quiet spell. Opening another page is the third moment (hooks/useNewVersionOnPageChange.ts). */
import { isBeingEdited, watchEdits } from "../mobile/editInProgress";
import { savedSince, sinceSave, stillTalkingToServer } from "./requestCorrelation";

/** Releases come many times a day: a tab takes a new one at most this often by itself. */
export const TAB_OLD_AFTER_MS = 2 * 60 * 60_000;
export const BACK_AFTER_MS = 2 * 60_000;
export const IDLE_AFTER_MS = 10 * 60_000;
export const REMIND_AFTER_MS = 30 * 60_000;
const LOOK_FOR_QUIET_MS = 15_000;

const TRIED_KEY = "conts-engine-version-tried";
const SCREEN_KEY = "conts-engine-kept-screen";

/** True once per version: a page still old after loading it is not loaded again by itself. Never without storage. */
export function claimVersion(version: string): boolean {
  try {
    if (sessionStorage.getItem(TRIED_KEY) === version) return false;
    sessionStorage.setItem(TRIED_KEY, version);
    return true;
  } catch {
    return false;
  }
}

/* The phone screens keep what is open in memory, so they say what to bring back; null: this one cannot be. */
let keeper: (() => unknown) | null = null;
export function registerScreenKeeper(next: () => unknown): () => void {
  keeper = next;
  return () => {
    if (keeper === next) keeper = null;
  };
}

const here = () => window.location.pathname + window.location.search;

export function keepScreen(): void {
  const screen = keeper?.();
  if (!screen) return;
  try {
    sessionStorage.setItem(SCREEN_KEY, JSON.stringify({ at: here(), screen }));
  } catch {
    /* storage blocked: nothing reloads by itself then */
  }
}

let taken: { screen: unknown } | null = null;
/** What was kept just before the reload, if the address is the same. Read as often as the first screen needs it, until
 *  forgetKeptScreen. */
export function keptScreen<T>(): T | null {
  if (!taken) {
    let screen: unknown = null;
    try {
      const raw = JSON.parse(sessionStorage.getItem(SCREEN_KEY) ?? "null") as { at?: string; screen?: unknown } | null;
      sessionStorage.removeItem(SCREEN_KEY);
      if (raw?.at === here()) screen = raw.screen ?? null;
    } catch {
      /* nothing kept */
    }
    taken = { screen };
  }
  return taken.screen as T | null;
}
export function forgetKeptScreen(): void {
  taken = { screen: null };
}

/** Signing out: what was kept is the last person's. */
export function forgetStoredScreen(): void {
  try {
    sessionStorage.removeItem(SCREEN_KEY);
  } catch {
    /* storage blocked: nothing was kept */
  }
}

/* The person has done something on this screen besides scrolling and following links. In-page Edit buttons, own
   drop-downs and rows held in memory leave nothing a field watcher could find, and a camera is opened before any photo
   exists. */
let acted = false;
/* When a file was last picked, dropped or pasted on this screen: it may be held where no field shows it. */
let filesAt: number | null = null;

/** Another screen: what was done on the last one went with it. */
export function forgetScreenActions(): void {
  acted = false;
  filesAt = null;
}

/** The update bar is about to ask a question: what is pressed to answer it is not doing something on the screen. Call
 *  the returned function once it is answered. */
export function beforeQuestion(): () => void {
  const was = acted;
  return () => { acted = was; };
}

function watchActions(): () => void {
  const isField = (t: EventTarget | null) =>
    t instanceof Element && t.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
  const note = (e: Event) => {
    acted = true;
    const data = (e as { dataTransfer?: DataTransfer | null }).dataTransfer ?? (e as { clipboardData?: DataTransfer | null }).clipboardData;
    if (data?.files.length || (e.type === "change" && (e.target as HTMLInputElement | null)?.type === "file")) filesAt = performance.now();
  };
  const press = (e: Event) => {
    if (!(e.target instanceof Element && e.target.closest("a[href], [data-new-version]"))) acted = true;
  };
  const key = (e: Event) => {
    if (isField(e.target)) acted = true;
  };
  const heard: [string, (e: Event) => void][] = [["input", note], ["change", note], ["drop", note], ["paste", note], ["click", press], ["keydown", key]];
  for (const [type, fn] of heard) document.addEventListener(type, fn, true);
  return () => {
    for (const [type, fn] of heard) document.removeEventListener(type, fn, true);
    forgetScreenActions();
  };
}

/** Whether something would really be lost, so Refresh now asks first: unsaved or typed work, a save on its way, a file
 *  not saved since it was picked, or work on a phone screen that cannot be brought back. */
export const wouldLoseWork = (): boolean =>
  stillTalkingToServer(performance.now())
  || isBeingEdited()
  || (filesAt !== null && !savedSince(filesAt))
  || (acted && keeper !== null && !keeper());

export interface WhenAwayPage {
  /** The newer version's id, once one is known. */
  newer: () => string | null;
  /** How long ago this page was loaded. */
  ageMs: () => number;
  reload: () => void;
}

/** Watches for the two quiet moments. `arrived` is called when a newer version becomes known. */
export function watchQuietMoments(page: WhenAwayPage): { arrived: () => void; stop: () => void } {
  const visible = () => !document.hidden;
  let touchedAt = Date.now();
  let hiddenAt: number | null = visible() ? null : Date.now();
  /* Set on a return after a while away, until a touch: the check for a newer version may answer a moment later. */
  let backAt: number | null = null;
  /** What holds a reload nobody pressed. A width of 0 is a frame that is not on screen. */
  const busy = () => acted || wouldLoseWork() || (keeper !== null && !keeper());

  function apply(): void {
    const version = page.newer();
    if (!version || !visible() || window.innerWidth <= 0 || page.ageMs() < TAB_OLD_AFTER_MS || busy() || !claimVersion(version)) return;
    page.reload();
  }

  const touch = () => {
    touchedAt = Date.now();
    backAt = null;
  };
  const onVisibility = () => {
    if (!visible()) {
      hiddenAt ??= Date.now();
      return;
    }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    // Coming back is itself the start of a new quiet spell.
    touchedAt = Date.now();
    if (away < BACK_AFTER_MS) return;
    backAt = touchedAt;
    apply();
  };

  const stopEdits = watchEdits();
  const touches = ["pointerdown", "keydown", "touchstart", "wheel", "scroll", "input", "change"];
  const stopActions = watchActions();
  for (const type of touches) document.addEventListener(type, touch, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  const quiet = window.setInterval(() => {
    if (Math.min(Date.now() - touchedAt, sinceSave(performance.now())) >= IDLE_AFTER_MS) apply();
  }, LOOK_FOR_QUIET_MS);

  return {
    arrived: () => {
      if (backAt !== null) apply();
    },
    stop: () => {
      stopEdits();
      for (const type of touches) document.removeEventListener(type, touch, { capture: true });
      stopActions();
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(quiet);
    },
  };
}
