import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useConfirm } from './ConfirmDialog';
import { useDevice } from '../lib/deviceClass';
import { BUILD_ID } from '../lib/buildId';
import { beforeQuestion, forgetScreen, hasFilledBox, watchFields } from '../lib/inUse';
import { BEFORE_NEW_VERSION } from '../lib/keptScreen';
import { claimVersion, couldLose, isBusyHere, REMIND_AFTER_MS, watchNewVersion } from '../lib/newVersion';
import { canTakeNewVersion, savingNow, sinceSave, stillTalkingToServer } from '../lib/onTheWay';
import { quietly } from '../lib/quietImport';
import { useSession } from '../lib/session';
import { hasUnsavedWork, NEW_VERSION_EVENT } from '../lib/unsavedWork';

/** The bar in English; the field app's other languages come with the portal's words (lib/portalI18n.ts). */
const ENGLISH = {
  ready: 'A newer version is ready. It will load by itself when you are free.',
  saveFirst: 'A newer version is ready. Save your work, then refresh.',
  refresh: 'Refresh now', later: 'Later',
  ask: 'Refresh now?', askBody: 'What you have not saved will be lost.', stay: 'Keep working',
};
const FIELD_ROLES = ['housekeeper', 'technician', 'renovator'];

const frameOpen = () => document.querySelector('iframe[title="Supply chain"]') !== null;
const address = () => window.location.pathname;
const busyHere = () => isBusyHere(document, address());

function takeNewVersion(): void {
  window.dispatchEvent(new Event(BEFORE_NEW_VERSION));
  window.location.reload();
}

async function latestVersion(): Promise<string | null> {
  const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return null;
  const { version } = (await r.json()) as { version?: string };
  return version && BUILD_ID && version !== BUILD_ID ? version : null;
}

/** Tells someone with Conts open that a newer version has been deployed, and loads it by itself when nothing would be
 *  lost: as another page opens, as they come back after a while away, or after a quiet spell (lib/newVersion.ts), in a
 *  tab loaded two hours ago or more. */
export default function UpdateNotice() {
  const [stale, setStale] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // A deploy took away a file this tab needed while something was unsaved (main.tsx): the notice asks for it to be
  // saved first.
  const [saveFirst, setSaveFirst] = useState(false);
  const [words, setWords] = useState(ENGLISH);
  const [confirmDialog, ask] = useConfirm();
  const role = useSession().user?.role;
  const device = useDevice();
  const version = useRef<string | null>(null);
  const look = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    const onNewVersion = () => { setStale(true); setDismissed(false); setSaveFirst(hasUnsavedWork() || savingNow(performance.now())); };
    window.addEventListener(NEW_VERSION_EVENT, onNewVersion);
    return () => window.removeEventListener(NEW_VERSION_EVENT, onNewVersion);
  }, []);

  const { pathname } = useLocation();
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    forgetScreen();
    void look.current();
    if (stale && canTakeNewVersion({ ageMs: Date.now() - performance.timeOrigin, now: performance.now(), pathname, unsaved: hasUnsavedWork(), frameOpen: frameOpen(), hidden: document.hidden })
      && claimVersion(version.current ?? 'missing-file')) takeNewVersion();
  }, [pathname, stale]);

  useEffect(() => {
    const stopFields = watchFields(document);
    const watch = watchNewVersion({
      doc: document,
      win: window,
      latest: latestVersion,
      found: newer => {
        version.current = newer;
        // The sign-in screen takes it straight away, unless a box is filled.
        if (address().endsWith('/login') && !hasFilledBox(document) && !stillTalkingToServer(performance.now()) && claimVersion(newer)) takeNewVersion();
        else setStale(true);
      },
      busy: busyHere,
      sinceSave: () => sinceSave(performance.now()),
      ageMs: () => Date.now() - performance.timeOrigin,
      reload: takeNewVersion,
    });
    look.current = watch.look;
    return () => { watch.stop(); stopFields(); };
  }, []);

  useEffect(() => {
    if (!stale || !role || !FIELD_ROLES.includes(role)) { setWords(ENGLISH); return; }
    let live = true;
    quietly(() => import('../lib/portalI18n'), null, address())
      .then(m => { if (live) setWords(m.STRINGS[m.portalLang()].update); })
      .catch(() => { /* English stays */ });
    return () => { live = false; };
  }, [stale, role]);

  // "Later" hides it for a while, not for good: an old tab would otherwise stay old all day.
  useEffect(() => {
    if (!dismissed) return;
    const t = window.setTimeout(() => setDismissed(false), REMIND_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [dismissed]);

  async function refreshNow() {
    if (couldLose(document, address())) {
      const answered = beforeQuestion();
      const answer = await ask({ title: words.ask, body: words.askBody, confirmLabel: words.refresh, cancelLabel: words.stay });
      answered();
      if (answer === null) return;
    }
    takeNewVersion();
  }

  if (!stale || dismissed) return null;
  return (
    <>
      {/* On a phone, a tablet and the field app this is part of the page, at the top (styles/devices.css). */}
      <div role="status" aria-live="polite" data-new-version data-save-first={saveFirst || undefined}
        data-in-flow={device.cls !== 'desktop' || (!!role && FIELD_ROLES.includes(role)) || undefined}
        className="fixed left-1/2 -translate-x-1/2 bottom-5 z-[90] flex items-center gap-3 w-[min(560px,calc(100vw-24px))] py-2.5 pl-4 pr-2.5 rounded-card bg-toast text-on-toast shadow-[var(--shadow-overlay)] text-[13.5px]">
        <span className="flex-1 min-w-0 leading-snug">{saveFirst ? words.saveFirst : words.ready}</span>
        <button type="button" onClick={() => void refreshNow()}
          className="h-8 px-3 rounded-control border-none cursor-pointer font-sans text-[13px] font-semibold bg-toast-action text-on-toast-action whitespace-nowrap">{words.refresh}</button>
        <button type="button" onClick={() => setDismissed(true)} aria-label={words.later}
          className="h-8 px-2 rounded-control border-none cursor-pointer font-sans text-[13px] bg-transparent text-on-toast/70 hover:text-on-toast whitespace-nowrap">{words.later}</button>
      </div>
      {confirmDialog}
    </>
  );
}
