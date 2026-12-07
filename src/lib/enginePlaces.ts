// Where each Supply chain menu's frame was last, for this browser tab. The address only names the menu
// (/projects/list), so a refresh or a page tab would otherwise open the menu's list, not the record that was open.

import type { SessionUser } from './types';

export const ENGINE_PLACES_KEY = 'conts.enginePlaces.v1';

/** Navigation state of a page tab click: go back to where that page was left, not to its menu's first screen. */
export const RESUME = { resume: true } as const;

export const isResume = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'resume' in state && state.resume === true;

const isPath = (v: unknown): v is string => typeof v === 'string' && v.startsWith('/') && !v.startsWith('//');

function readPlaces(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(ENGINE_PLACES_KEY) ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => isPath(e[1])));
  } catch {
    return {};
  }
}

export const lastEnginePath = (menu: string): string | null => readPlaces()[menu] ?? null;

export function rememberEnginePath(menu: string, path: string): void {
  try {
    sessionStorage.setItem(ENGINE_PLACES_KEY, JSON.stringify({ ...readPlaces(), [menu]: path }));
  } catch { /* storage blocked: a page tab or a refresh opens the menu's list */ }
}

const ENGINE_SIGN_IN_KEY = 'conts.engineSignIn.v1';

export type EngineSession = { site: string; token: string; sessionPass: string | null; userId?: string };
export type KeptEngineSignIn = { session: EngineSession; signedInAt: number };

export const engineSignInOwner = (user: SessionUser): string =>
  JSON.stringify([user.id, user.role, user.permissions, user.access ?? null]);

const isEngineSession = (candidate: unknown): candidate is EngineSession =>
  typeof candidate === 'object' && candidate !== null
  && 'site' in candidate && typeof candidate.site === 'string'
  && 'token' in candidate && typeof candidate.token === 'string'
  && 'sessionPass' in candidate && (candidate.sessionPass === null || typeof candidate.sessionPass === 'string');

export function keptEngineSignIn(owner: string | null, maxAgeMs: number): KeptEngineSignIn | null {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(ENGINE_SIGN_IN_KEY) ?? 'null');
    if (typeof kept !== 'object' || kept === null || !('owner' in kept) || !('signedInAt' in kept) || !('session' in kept)) return null;
    if (typeof kept.signedInAt !== 'number' || Date.now() - kept.signedInAt >= maxAgeMs || !isEngineSession(kept.session)) return null;
    if (owner !== null && kept.owner !== owner) return null;
    return { session: kept.session, signedInAt: kept.signedInAt };
  } catch {
    return null;
  }
}

export function keepEngineSignIn(owner: string, kept: KeptEngineSignIn): void {
  try {
    sessionStorage.setItem(ENGINE_SIGN_IN_KEY, JSON.stringify({ owner, ...kept }));
  } catch { /* storage blocked: the next load signs in again */ }
}

export function forgetEngineSignIn(): void {
  try { sessionStorage.removeItem(ENGINE_SIGN_IN_KEY); } catch { /* storage blocked: nothing was kept */ }
}
