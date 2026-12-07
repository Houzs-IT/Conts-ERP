import { useEffect, useRef, useState } from 'react';
import { StaleBanner } from './DataState';
import { RowsSkeleton } from './Loading';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { findNav } from '../lib/navigation';
import { ENGINE_PATH, engineAddress, menuPathFor, openablePath } from '../lib/scmEngine';
import { type EngineSession, engineSignInOwner, forgetEngineSignIn, isResume, keepEngineSignIn, keptEngineSignIn, lastEnginePath, rememberEnginePath } from '../lib/enginePlaces';
import { useSession } from '../lib/session';
import { color } from '../theme';

const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Well inside the engine's 7-day session (engine/backend/src/services/auth.ts), so a tab left open never shows its sign-in.
const ENGINE_SIGN_IN_MAX_AGE_MS = 24 * 3600e3;
const BELOW_ENGINE_SESSION_PASS_LIFETIME_MS = 7 * 3600e3;
const USED_SUPPLY_CHAIN_KEY = 'conts.usedSupplyChain';
const SCREENS_NOT_OPENED = 'The supply chain screens could not be opened.';
const requestEngineSession = () => api.post<EngineSession>('/supply-chain/engine-session');
// Asked for before the session is read, so who it was made for is known only from the server's answer.
let signInAtLoad: Promise<EngineSession> | null = null;
// Kept with the person it was made for, so someone signing in next on the same tab never receives it.
let earlySignIn: { userId: string; at: number; session: Promise<EngineSession> } | null = null;
let frameOpenedBy: string | null = null;
// Who may be signed in early: set by the app shell once it knows the engine is on for this person, else null.
let armedFor: string | null = null;
// The menu can ask (its effects run before the shell's) before the shell knows the engine is on.
let askedBeforeArmed = false;
const earlyFor = (userId: string) =>
  earlySignIn?.userId === userId && Date.now() - earlySignIn.at < ENGINE_SIGN_IN_MAX_AGE_MS ? earlySignIn.session : null;

/** For people who have used Supply chain on this browser before: signs in to the engine just before they need it
 *  (engineSoon below), so their first Supply chain click does not wait for it. One sign-in serves until it is a day
 *  old (ENGINE_SIGN_IN_MAX_AGE_MS), however often it is asked for. */
export function signInToEngineEarly(userId: string) {
  let usedBefore = false;
  try { usedBefore = localStorage.getItem(USED_SUPPLY_CHAIN_KEY) === '1'; } catch { /* storage blocked */ }
  if (!usedBefore || frameOpenedBy === userId || earlyFor(userId) || keptEngineSignIn(null, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS)) return;
  const session = requestEngineSession();
  session.catch(() => { /* the frame asks again when it opens */ });
  earlySignIn = { userId, at: Date.now(), session };
}

// A load that opens on a supply chain screen signs in beside the session read: the frame cannot start until it answers.
export function signInToEngineAtLoad(path: string) {
  if (!ENGINE_PATH[path] || keptEngineSignIn(null, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS)) return;
  signInAtLoad = requestEngineSession();
  signInAtLoad.catch(() => { /* the frame asks again when it opens */ });
}

/** The app shell says whether this person may use the engine here (null: not, or not known yet). */
export function armEngineSignIn(userId: string | null) {
  armedFor = userId;
  if (userId && askedBeforeArmed) signInToEngineEarly(userId);
  askedBeforeArmed = false;
}

/** A supply chain screen is about to be wanted (the Supply chain side of the menu is open, or the pointer is on an
 *  engine menu item): sign in early then, never on every page load (performance, 12 Nov 2026: the sign-in took about
 *  1s on every Rental page load, for screens that never use it). */
export function engineSoon() {
  if (armedFor) signInToEngineEarly(armedFor);
  else askedBeforeArmed = true;
}

/** The supply chain engine's screen for the current menu item, shown inside this app. The server signs
 *  the person into the engine once; after that the frame stays loaded and is told where to go as the
 *  menu changes, so moving between supply chain screens does not reload it. */
export default function SupplyChainEngine({ enginePath, active = true }: { enginePath: string; active?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [started, setStarted] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  // Until the engine's page has loaded, the frame holds about:blank: a post to the engine's origin is refused then,
  // with a console warning. Its load event or its 'conts:ready' says it is there; a new frame (after an error) starts over.
  const frameLoaded = useRef(false);
  const site = useRef('');
  const location = useLocation();
  // A record named in the address (?engine=) always wins over the one this tab remembers.
  const isDeepLink = useRef(false);
  isDeepLink.current = new URLSearchParams(location.search).has('engine');
  // Only for the load it was saved for: any later menu click or link goes where it says.
  const restored = useRef(isDeepLink.current ? null : lastEnginePath(location.pathname));
  const restoredFor = useRef(location.key);
  // A page tab goes back to the record its menu was left on; a menu click or a link opens what it names.
  if (location.key !== restoredFor.current) {
    restoredFor.current = location.key;
    restored.current = isResume(location.state) && !isDeepLink.current ? lastEnginePath(location.pathname) : null;
  }
  const wanted = useRef(enginePath);
  wanted.current = restored.current ?? enginePath;
  const navigate = useNavigate();
  const here = useRef(location.pathname);
  here.current = location.pathname;
  const hereAddress = useRef(location.pathname + location.search);
  hereAddress.current = location.pathname + location.search;
  // The menu address the frame moved to by itself: following it must not steer the frame back to the list.
  const followed = useRef<string | null>(null);
  const isActive = useRef(active);
  isActive.current = active;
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
    frameOpenedBy = userId;
    try { localStorage.setItem(USED_SUPPLY_CHAIN_KEY, '1'); } catch { /* storage blocked */ }
    const atLoad = signInAtLoad;
    signInAtLoad = null;
    const owner = signInOwner.current;
    const kept = owner ? keptEngineSignIn(owner, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS) : null;
    isOnKeptSignIn.current = kept !== null;
    const early = earlyFor(userId) ?? atLoad?.then(r => (r.userId === userId ? r : requestEngineSession())) ?? null;
    earlySignIn = null;
    const signIn: Promise<{ session: EngineSession; signedInAt: number }> = kept
      ? Promise.resolve(kept)
      : (early ? early.catch(requestEngineSession) : requestEngineSession()).then(session => {
        const fresh = { session, signedInAt: Date.now() };
        if (owner) keepEngineSignIn(owner, fresh);
        return fresh;
      });
    signIn
      .then(({ session: engineSession, signedInAt: mintedAt }) => {
        if (!live) return;
        site.current = engineSession.site;
        signedInAt.current = mintedAt;
        // In the fragment: never sent to a server, and the engine removes it as soon as it has read it.
        setSrc(`${engineSession.site}/#conts=${b64url(JSON.stringify({ t: engineSession.token, sp: engineSession.sessionPass ?? undefined, p: wanted.current }))}`);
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
    if (site.current && frameLoaded.current) frame.current?.contentWindow?.postMessage({ type: 'conts:theme', theme, side }, site.current);
  };
  useEffect(() => {
    const mo = new MutationObserver(tellTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-side'] });
    return () => mo.disconnect();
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
      }
      if (e.data?.type === 'conts:shown') setStarted(true);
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
  };

  if (error) {
    return (
      <div style={{ padding: '24px 28px' }}><StaleBanner message={error} onRetry={() => setAttempt(n => n + 1)} /></div>
    );
  }
  // Names the menu item that was opened (Mail Center, Sales orders…), not the module behind it.
  const opening = (
    <div role="status" style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ fontSize: 13.5, color: color.textMuted }}>Opening {findNav(location.pathname)?.label ?? 'this screen'}…</div>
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
