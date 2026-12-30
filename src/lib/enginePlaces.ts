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

/** The frame said the record at `path` was not found: a menu left on it goes back to its list next time, instead of
 *  reopening the missing record (experience walk W8-42). A menu since left elsewhere keeps its place. */
export function forgetEnginePath(menu: string, path: string): void {
  const places = readPlaces();
  if (places[menu] !== path) return;
  delete places[menu];
  try {
    sessionStorage.setItem(ENGINE_PLACES_KEY, JSON.stringify(places));
  } catch { /* storage blocked: nothing was kept */ }
}

const ENGINE_SIGN_IN_KEY = 'conts.engineSignIn.v1';

export type EngineSession = { site: string; token: string; sessionPass: string | null; userId?: string };
export type KeptEngineSignIn = { session: EngineSession; signedInAt: number };

export const engineSignInOwner = (user: SessionUser): string =>
  JSON.stringify([user.id, user.role, user.permissions, user.access ?? null]);

export function keptEngineSignIn(owner: string | null, maxAgeMs: number): KeptEngineSignIn | null {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(ENGINE_SIGN_IN_KEY) ?? 'null');
    if (!Array.isArray(kept)) return null;
    const [keptOwner, signedInAt, site, token, sessionPass]: unknown[] = kept;
    if (typeof signedInAt !== 'number' || Date.now() - signedInAt >= maxAgeMs || typeof site !== 'string' || typeof token !== 'string') return null;
    if (owner !== null && keptOwner !== owner) return null;
    return { session: { site, token, sessionPass: typeof sessionPass === 'string' ? sessionPass : null }, signedInAt };
  } catch {
    return null;
  }
}

export function keepEngineSignIn(owner: string, kept: KeptEngineSignIn): void {
  try {
    sessionStorage.setItem(ENGINE_SIGN_IN_KEY, JSON.stringify([owner, kept.signedInAt, kept.session.site, kept.session.token, kept.session.sessionPass]));
  } catch { /* storage blocked: the next load signs in again */ }
}

export function forgetEngineSignIn(): void {
  try { sessionStorage.removeItem(ENGINE_SIGN_IN_KEY); } catch { /* storage blocked: nothing was kept */ }
}

/** On sign-out: asks the supply chain screens in the frame to drop their own sign-in and kept copies, and waits a
 *  moment for the answer, so the next person on a shared phone or desk starts clean. */
export function clearEngineFrame(
  frame: HTMLIFrameElement | null = document.querySelector<HTMLIFrameElement>('iframe[title="Supply chain"]'),
  waitMs = 800,
): Promise<void> {
  const target = frame?.contentWindow;
  let origin = '';
  try { origin = new URL(frame?.src ?? '').origin; } catch { /* no frame, or nothing loaded in it */ }
  if (!target || !origin || origin === 'null') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { window.removeEventListener('message', heard); clearTimeout(timer); resolve(); };
    const heard = (e: MessageEvent) => {
      if (e.source === target && e.origin === origin && (e.data as { type?: string } | null)?.type === 'conts:cleared') done();
    };
    const timer = setTimeout(done, waitMs);
    window.addEventListener('message', heard);
    target.postMessage({ type: 'conts:sign-out' }, origin);
  });
}
