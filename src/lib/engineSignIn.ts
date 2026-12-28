import { api } from './api';
import { ENGINE_PATH } from './scmEngine';
import { type EngineSession, type KeptEngineSignIn, keepEngineSignIn, keptEngineSignIn } from './enginePlaces';

export const ENGINE_SIGN_IN_MAX_AGE_MS = 24 * 3600e3;
const BELOW_ENGINE_SESSION_PASS_LIFETIME_MS = 7 * 3600e3;
const USED_SUPPLY_CHAIN_KEY = 'conts.usedSupplyChain';
const requestEngineSession = () => api.post<EngineSession>('/supply-chain/engine-session');
export const loadEngineFrame = () => import('../components/SupplyChainEngine');
let signInAtLoad: Promise<EngineSession> | null = null;
let earlySignIn: { userId: string; at: number; session: Promise<EngineSession> } | null = null;
let frameOpenedBy: string | null = null;
let armedFor: string | null = null;
let askedBeforeArmed = false;
const earlyFor = (userId: string) =>
  earlySignIn?.userId === userId && Date.now() - earlySignIn.at < ENGINE_SIGN_IN_MAX_AGE_MS ? earlySignIn.session : null;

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

export function signInToEngineAtLoad(path: string) {
  if (!ENGINE_PATH[path]) return;
  void loadEngineFrame().catch(() => undefined);
  if (keptEngineSignIn(null, BELOW_ENGINE_SESSION_PASS_LIFETIME_MS)) return;
  signInAtLoad = requestEngineSession();
  signInAtLoad.catch(() => { /* the frame asks again when it opens */ });
}

export function armEngineSignIn(userId: string | null) {
  armedFor = userId;
  if (userId && askedBeforeArmed) signInToEngineEarly(userId);
  askedBeforeArmed = false;
}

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
