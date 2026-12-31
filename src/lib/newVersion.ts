/** When a newer version is loaded by itself while the person stays on the page: as they come back after a while away,
 *  or after a quiet spell. Opening another page is the third moment (components/UpdateNotice.tsx). */
import { hasActed, isBeingUsed } from './inUse';
import { stillTalkingToServer, TAB_OLD_AFTER_MS } from './onTheWay';
import { hasUnsavedWork } from './unsavedWork';

export const CHECK_EVERY_MS = 2 * 60_000;
export const BACK_AFTER_MS = 2 * 60_000;
export const IDLE_AFTER_MS = 10 * 60_000;
export const REMIND_AFTER_MS = 30 * 60_000;
/** Coming back to the tab fires both focus and visibilitychange: one request is enough. */
const SAME_CHECK_MS = 10_000;
const LOOK_FOR_QUIET_MS = 15_000;

const TRIED_KEY = 'conts-version-tried';

/** True once per version: a page still old after loading it is not loaded again by itself. Never without storage. */
export function claimVersion(version: string, storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => sessionStorage): boolean {
  try {
    const kept = storage();
    if (kept.getItem(TRIED_KEY) === version) return false;
    kept.setItem(TRIED_KEY, version);
    return true;
  } catch { return false; }
}

/** What a reload could really lose: Refresh now asks first when this is true. The supply chain frame keeps what was
 *  typed in it and takes new versions by itself; a new form's own address may hold what was handed to it. */
export function couldLose(doc: Document, pathname: string): boolean {
  return hasUnsavedWork() || stillTalkingToServer(performance.now()) || doc.querySelector('iframe[title="Supply chain"]') !== null
    || /\/(new|edit)(\/|$)/.test(pathname) || isBeingUsed(doc);
}

/** What holds a reload nobody pressed, while the person is still on this page: any doubt counts. */
export function isBusyHere(doc: Document, pathname: string): boolean {
  return hasActed() || couldLose(doc, pathname);
}

export interface NewVersionPage {
  doc: Document;
  win: Window;
  /** The newer version's id, or null: none, or no readable answer. */
  latest: () => Promise<string | null>;
  found: (version: string) => void;
  /** Anything a reload would lose right now. */
  busy: () => boolean;
  /** How long ago the last save ended (lib/onTheWay.ts). */
  sinceSave: () => number;
  /** How long ago this page was loaded. */
  ageMs: () => number;
  reload: (version: string) => void;
}

export function watchNewVersion(page: NewVersionPage): { look: () => Promise<void>; stop: () => void } {
  const { doc, win } = page;
  const visible = () => doc.visibilityState === 'visible';
  let stopped = false;
  let newer: string | null = null;
  let touchedAt = Date.now();
  let hiddenAt: number | null = visible() ? null : Date.now();
  let asked: { at: number; answer: Promise<void> } | null = null;

  function look(): Promise<void> {
    if (!visible()) return Promise.resolve();
    if (asked && Date.now() - asked.at < SAME_CHECK_MS) return asked.answer;
    const answer = page.latest().catch(() => null).then(version => {
      if (stopped || !version) return;
      newer = version;
      page.found(version);
    });
    asked = { at: Date.now(), answer };
    return answer;
  }

  function apply(): void {
    if (stopped || !newer || !visible() || page.ageMs() < TAB_OLD_AFTER_MS || page.busy() || !claimVersion(newer)) return;
    page.reload(newer);
  }

  const touch = () => { touchedAt = Date.now(); };
  const onVisibility = async () => {
    if (!visible()) { hiddenAt ??= Date.now(); return; }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    // Coming back is itself the start of a new quiet spell.
    const backAt = Date.now();
    touchedAt = backAt - 1;
    await look();
    // Not once they have started on the page again.
    if (away >= BACK_AFTER_MS && touchedAt < backAt) apply();
  };

  const touches = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'input', 'change'];
  for (const type of touches) doc.addEventListener(type, touch, { capture: true, passive: true });
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', look);
  const checks = setInterval(() => void look(), CHECK_EVERY_MS);
  const quiet = setInterval(() => {
    if (Math.min(Date.now() - touchedAt, page.sinceSave()) >= IDLE_AFTER_MS) apply();
  }, LOOK_FOR_QUIET_MS);
  void look();

  return {
    look,
    stop: () => {
      stopped = true;
      for (const type of touches) doc.removeEventListener(type, touch, { capture: true });
      doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('focus', look);
      clearInterval(checks);
      clearInterval(quiet);
    },
  };
}
