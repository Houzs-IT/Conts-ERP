import { useEffect, useRef, useState } from 'react';
import { StaleBanner } from './DataState';
import { RowsSkeleton } from './Loading';
import { useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../lib/api';
import { findNav } from '../lib/navigation';
import { engineAddress, engineScreenAt, menuPathFor, openablePath } from '../lib/scmEngine';
import { engineSignInOwner, forgetEnginePath, forgetEngineSignIn, isResume, lastEnginePath, rememberEnginePath } from '../lib/enginePlaces';
import { forgetEngineRecord, readTabs, writeTabs } from '../lib/pageTabs';
import { ENGINE_SIGN_IN_MAX_AGE_MS, openEngineSignIn } from '../lib/engineSignIn';
import { useSession } from '../lib/session';
import { takeRows } from '../lib/pageSpeedStart';
import { engineFileProblem, saveEngineFile } from '../lib/engineFile';
import { useToast } from './Toast';
import { frameRefused, testerPass } from '../../engine/frontend/src/conts/system-upgrade/start';
import { color } from '../theme';

const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const SCREENS_NOT_OPENED = 'The supply chain screens could not be opened.';

/** The supply chain engine's screen for the current menu item, shown inside this app. The server signs
 *  the person into the engine once; after that the frame stays loaded and is told where to go as the
 *  menu changes, so moving between supply chain screens does not reload it. */
export default function SupplyChainEngine({ enginePath, active = true }: { enginePath: string; active?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [started, setStarted] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  // Until the engine's page has loaded, the frame holds about:blank: a post to the engine's origin is refused then,
  // with a console warning. Its load event or its 'conts:ready' says it is there; a new frame (after an error) starts over.
  const frameLoaded = useRef(false);
  const site = useRef('');
  const location = useLocation();
  const screenMenu = engineScreenAt(location.pathname, location.search)?.menu ?? location.pathname;
  // A record named in the address (?engine=) always wins over the one this tab remembers.
  const isDeepLink = useRef(false);
  isDeepLink.current = new URLSearchParams(location.search).has('engine') || screenMenu !== location.pathname;
  // Only for the load it was saved for: any later menu click or link goes where it says.
  const restored = useRef(isDeepLink.current ? null : lastEnginePath(screenMenu));
  const restoredFor = useRef(location.key);
  // A page tab goes back to the record its menu was left on; a menu click or a link opens what it names.
  if (location.key !== restoredFor.current) {
    restoredFor.current = location.key;
    restored.current = isResume(location.state) && !isDeepLink.current ? lastEnginePath(screenMenu) : null;
  }
  const wanted = useRef(enginePath);
  wanted.current = restored.current ?? enginePath;
  const navigate = useNavigate();
  const here = useRef(screenMenu);
  here.current = screenMenu;
  const hereAddress = useRef(location.pathname + location.search);
  hereAddress.current = location.pathname + location.search;
  // The menu address the frame moved to by itself: following it must not steer the frame back to the list.
  const followed = useRef<string | null>(null);
  const isActive = useRef(active);
  isActive.current = active;
  // The engine says when it shows an update bar of its own, so only one is drawn (styles/devices.css).
  const [engineBar, setEngineBar] = useState(false);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-engine-bar', active && engineBar && !error);
    return () => { document.documentElement.removeAttribute('data-engine-bar'); };
  }, [active, engineBar, error]);
  const signedInAt = useRef(0);
  const sessionUser = useSession().user;
  const userId = sessionUser?.id ?? '';
  const signInOwner = useRef('');
  signInOwner.current = sessionUser ? engineSignInOwner(sessionUser) : '';
  const isOnKeptSignIn = useRef(false);

  useEffect(() => {
    let live = true;
    setError(null);
    setStarted(false);
    const { isKept, signIn } = openEngineSignIn(userId, signInOwner.current);
    isOnKeptSignIn.current = isKept;
    signIn
      .then(({ session: engineSession, signedInAt: mintedAt }) => {
        if (!live) return;
        site.current = engineSession.site;
        signedInAt.current = mintedAt;
        // In the fragment: never sent to a server, and the engine removes it as soon as it has read it.
        setSrc(`${engineSession.site}/#conts=${b64url(JSON.stringify({ t: engineSession.token, sp: engineSession.sessionPass ?? undefined, p: wanted.current, th: document.documentElement.dataset.theme === 'theconts-dark' ? 'dark' : 'light' }))}`);
      })
      .catch(e => { if (live) setError(errorMessage(e, SCREENS_NOT_OPENED)); });
    return () => { live = false; };
  }, [attempt]);

  useEffect(() => {
    if (active && signedInAt.current && Date.now() - signedInAt.current > ENGINE_SIGN_IN_MAX_AGE_MS) setAttempt(n => n + 1);
  }, [active]);

  // Never a loading message for good: an engine that does not say it is showing (an older build) is revealed anyway.
  useEffect(() => {
    if (!src) return;
    const t = window.setTimeout(() => setStarted(true), 20000);
    return () => window.clearTimeout(t);
  }, [src]);

  // The frame's Dream Crafter screens follow the theme: told when it is ready (below) and whenever data-theme changes.
  const tellTheme = () => {
    const theme = document.documentElement.dataset.theme === 'theconts-dark' ? 'dark' : 'light';
    const side = document.documentElement.dataset.side === 'dream-crafter' ? 'dream-crafter' : 'conts';
    if (site.current && frameLoaded.current) frame.current?.contentWindow?.postMessage({ type: 'conts:theme', theme, side, app: !!window.Capacitor }, site.current);
  };
  useEffect(() => {
    const mo = new MutationObserver(tellTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-side'] });
    return () => mo.disconnect();
  }, []);
  // During maintenance a tester's code opens the frame too; it cannot read this site's cookie.
  const tellTester = () => void testerPass().then(pass => {
    if (site.current && frameLoaded.current) frame.current?.contentWindow?.postMessage({ type: 'conts:tester', pass }, site.current);
  });
  useEffect(() => {
    window.addEventListener('conts:maintenance', tellTester);
    return () => window.removeEventListener('conts:maintenance', tellTester);
  }, []);
  const steer = () => { if (site.current && frameLoaded.current) frame.current?.contentWindow?.postMessage({ type: 'conts:navigate', path: wanted.current }, site.current); };
  // On every menu click, the item already open included (location.key changes), so it leaves a record. The path is
  // watched too: an address typed or changed in the bar twice in a row keeps the same key ("default").
  useEffect(() => {
    if (!active) return;
    // Steering to the screen the frame is already on would reset its phone screens (engine conts/embed.ts).
    if (followed.current === location.pathname + location.search) { followed.current = null; return; }
    steer();
  }, [location.key, location.pathname, location.search, src, active]);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== site.current || e.source !== frame.current?.contentWindow) return;
      // The engine says when it has started, in case a menu click arrived before it was listening.
      if (e.data?.type === 'conts:ready') {
        frameLoaded.current = true;
        // The frame's own Refresh reloads it alone: it goes back to the record it was on, not to this menu's list.
        const back = isDeepLink.current ? null : lastEnginePath(here.current);
        if (back) wanted.current = back;
        steer();
        tellTheme();
        tellTester();
      }
      if (e.data?.type === 'conts:maintenance') frameRefused(e.data.press === true);
      if (e.data?.type === 'conts:shown') setStarted(true);
      if (e.data?.type === 'conts:update-bar') setEngineBar(e.data.shown === true);
      if (e.data?.type === 'conts:page-speed') takeRows(e.data.rows, e.data.requests);
      // In the phone app the frame cannot save or print a file itself (engine conts/phoneFiles.ts).
      if (e.data?.type === 'conts:file' && window.Capacitor) {
        if (e.data.problem) toast({ tone: 'warning', ...engineFileProblem(e.data.problem) });
        else saveEngineFile(e.data.file, e.data.name);
      }
      if (e.data?.type === 'conts:signed-out') {
        forgetEngineSignIn();
        frameLoaded.current = false;
        if (isOnKeptSignIn.current) setAttempt(n => n + 1);
        else setError(SCREENS_NOT_OPENED);
      }
      // A link inside the frame moved it: the address (with the open record) and the menu follow, without a new history entry.
      if (e.data?.type === 'conts:location' && typeof e.data.path === 'string' && isActive.current) {
        // A screen in both sidebars (Finance) resolves to the one open now, so the sidebar does not jump.
        const menu = menuPathFor(e.data.path, here.current) ?? here.current;
        rememberEnginePath(menu, e.data.path);
        const address = engineAddress(menu, e.data.path);
        // The frame can say so twice before the address changes: a second navigate would steer it back to the list.
        if (address !== hereAddress.current && address !== followed.current) { followed.current = address; navigate(address, { replace: true }); }
      }
      // The record on screen was not found: the menu and its page tab stop going back to it (experience walk W8-42).
      if (e.data?.type === 'conts:missing' && typeof e.data.path === 'string') {
        const menu = menuPathFor(e.data.path, here.current) ?? here.current;
        forgetEnginePath(menu, e.data.path);
        writeTabs(forgetEngineRecord(readTabs(), menu, e.data.path));
      }
      // A Property OS page the frame asks to open (Maintenance spend's job: chew, 4 Dec 2026), only one openablePath
      // allows. A new history entry, so Back returns to the frame's screen.
      if (e.data?.type === 'conts:open' && isActive.current) {
        const to = openablePath(e.data.path);
        if (to) navigate(to);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => { if (error) frameLoaded.current = false; }, [error]);
  // Fires after the engine's page has loaded (its 'conts:ready' usually comes first): steer and theme then, as on ready.
  const onFrameLoad = () => {
    if (frameLoaded.current) return;
    frameLoaded.current = true;
    steer();
    tellTheme();
    tellTester();
  };

  if (error) {
    return (
      <div style={{ padding: '24px 28px' }}><StaleBanner message={error} onRetry={() => setAttempt(n => n + 1)} /></div>
    );
  }
  // Names the menu item that was opened (Mail Center, Sales orders…), not the module behind it.
  const opening = (
    <div role="status" style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ fontSize: 13.5, color: color.textMuted }}>Opening {findNav(screenMenu)?.label ?? 'this screen'}…</div>
      <RowsSkeleton rows={6} cols={4} header={false} />
    </div>
  );
  if (!src) return opening;
  // The frame loads underneath; the message stays over it until the engine shows a screen.
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <iframe ref={frame} src={src} title="Supply chain" onLoad={onFrameLoad}
        style={{ flex: 1, width: '100%', minHeight: 0, border: 'none', display: 'block', background: color.page }} />
      {!started && <div style={{ position: 'absolute', inset: 0, background: color.page }}>{opening}</div>}
    </div>
  );
}
