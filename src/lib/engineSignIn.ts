import { api } from './api';
import { ENGINE_PATH } from './scmEngine';
import { type EngineSession, type KeptEngineSignIn, keepEngineSignIn, keptEngineSignIn } from './enginePlaces';

// Inside the engine's 26-hour sign-on session (engine/backend/src/conts/sso-account.ts), so a tab left open never shows its sign-in.
export const ENGINE_SIGN_IN_MAX_AGE_MS = 24 * 3600e3;
const BELOW_ENGINE_SESSION_PASS_LIFETIME_MS = 7 * 3600e3;
const USED_SUPPLY_CHAIN_KEY = 'conts.usedSupplyChain';
const requestEngineSession = () => api.post<EngineSession>('/supply-chain/engine-session');
export const loadEngineFrame = () => import('../components/SupplyChainEngine');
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
  if (!usedBefore || frameOpenedBy === userId || earlyFor(userId)) return;
  void loadEngineFrame().catch(() => undefined);
  if (keptEngineSignIn(null, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS)) return;
  const session = requestEngineSession();
  session.catch(() => { /* the frame asks again when it opens */ });
  earlySignIn = { userId, at: Date.now(), session };
}

// A load that opens on a supply chain screen signs in beside the session read: the frame cannot start until it answers.
export function signInToEngineAtLoad(path: string) {
  if (!ENGINE_PATH[path]) return;
  void loadEngineFrame().catch(() => undefined);
  if (keptEngineSignIn(null, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS)) return;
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

export function openEngineSignIn(userId: string, owner: string): { isKept: boolean; signIn: Promise<KeptEngineSignIn> } {
  frameOpenedBy = userId;
  try { localStorage.setItem(USED_SUPPLY_CHAIN_KEY, '1'); } catch { /* storage blocked */ }
  const atLoad = signInAtLoad;
  signInAtLoad = null;
  const kept = owner ? keptEngineSignIn(owner, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS) : null;
  const early = earlyFor(userId) ?? atLoad?.then(r => (r.userId === userId ? r : requestEngineSession())) ?? null;
  earlySignIn = null;
  if (kept) return { isKept: true, signIn: Promise.resolve(kept) };
  const signIn = (early ? early.catch(requestEngineSession) : requestEngineSession()).then(session => {
    const fresh = { session, signedInAt: Date.now() };
    if (owner) keepEngineSignIn(owner, fresh);
    return fresh;
  });
  return { isKept: false, signIn };
}
