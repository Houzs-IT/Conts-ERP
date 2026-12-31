import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { dropAllKept } from './keptScreen';
import { api, ApiFailure } from './api';
import { twoStepPrompt } from './twoStepPrompt';
import { invalidateCachePrefix } from './cached-fetch';
import type { SessionUser } from './types';
import { go } from './go';
import { confirmLeaving } from './useLeaveGuard';
import { isFieldRole } from './fieldRoles';
import { clearSnapshots, setSnapshotOwner, snapshotOwner, snapshotsReady } from './snapshots';
import { claimTabs } from './pageTabs';
import { takeAiConnect } from './aiConnectReturn';
import { screenClosed } from './navigation';
import { clearEngineFrame, forgetEngineSignIn } from './enginePlaces';
import { forgetNavCounts } from './navBadges';

/** The password was right and the account has two-step sign-in on: the code is asked for next. */
export interface TwoStep { challenge: string; backupOnly: boolean }
type SignedIn = { home: string; twoStep?: undefined } | { home?: undefined; twoStep: TwoStep };

export type PinHelp = { outcome: 'sent' };

interface SessionCtx {
  user: SessionUser | null;
  loading: boolean;
  login: (email: string, password: string, remember: boolean) => Promise<SignedIn>;
  loginPin: (employeeId: string, pin: string, remember: boolean) => Promise<SignedIn>;
  verifyCode: (challenge: string, code: string, remember: boolean) => Promise<SignedIn>;
  logout: () => Promise<void>;
  requestReset: (email: string) => Promise<void>;
  changePassword: (password: string) => Promise<void>;
  resetPassword: (token: string, password: string) => Promise<SignedIn>;
  checkResetToken: (token: string) => Promise<{ employeeId: string | null }>;
  requestPin: (employeeId: string, toOffice?: boolean) => Promise<PinHelp>;
  can: (resource: string, action: string) => boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionCtx | null>(null);

/** DEV-only stand-in used when no backend is reachable, so the whole app (every
 *  page on its mock fallback) is browsable for frontend work. Never used in a
 *  production build — see refresh(). Visit /login to still see the sign-in screen. */
const DEV_USER: SessionUser = {
  id: 'dev-admin',
  fullName: 'Dev Admin',
  email: 'dev@theconts.com',
  role: 'management',
  mustChangePassword: false,
  locale: 'en-MY',
  permissions: [],
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  /** The saved snapshots follow the person (lib/snapshots.ts): set before the screens render, so the first one can
   *  use them, and a different person, role, view-as or permission set drops the ones kept before. The row of open
   *  pages follows the person the same way (lib/pageTabs.ts claimTabs). */
  const setUser = (next: SessionUser | null) => {
    setSnapshotOwner(next);
    if (next) claimTabs(snapshotOwner(next));
    setUserState(next);
  };

  const refresh = async () => {
    try {
      // The stored snapshots are read alongside the session (capped wait), so the first screen can show them.
      const [res] = await Promise.all([api.get<{ user: SessionUser }>('/auth/session'), snapshotsReady()]);
      setUser(res.user);
    } catch {
      // DEV-only: with no backend running, sign in as an admin so every page is
      // reachable for frontend work. Stripped from production builds. Visit
      // /login to still exercise the real sign-in screen.
      if (import.meta.env.DEV && !window.location.pathname.startsWith('/login')) {
        setUser(DEV_USER);
      } else {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    const again = () => { void refresh(); };
    // Signed out from elsewhere, or the time ran out: what was read for this person goes, then the session is re-read.
    const gone = () => { invalidateCachePrefix(''); clearSnapshots(); forgetEngineSignIn(); void clearEngineFrame(); void refresh(); };
    window.addEventListener('conts:password-change-required', again);
    window.addEventListener('conts:signed-out', gone);
    return () => {
      window.removeEventListener('conts:password-change-required', again);
      window.removeEventListener('conts:signed-out', gone);
    };
  }, []);

  type SignInAnswer = { user: SessionUser; home: string; twoStep?: undefined } | { twoStep: true; challenge: string; backupOnly: boolean };
  const finish = (res: SignInAnswer): SignedIn => {
    if (res.twoStep) return { twoStep: { challenge: res.challenge, backupOnly: res.backupOnly } };
    forgetNavCounts();
    setUser(res.user);
    // Signed in from an AI app's "Allow?" screen: back to it, not the home screen.
    // A landing screen closed to them goes to "/", which opens the first one they can (App.tsx).
    go(takeAiConnect() ?? (screenClosed(res.home.split('?')[0], res.user.access) ? '/' : res.home));
    return { home: res.home };
  };

  const login = async (email: string, password: string, remember: boolean) => {
    const done = finish(await api.post<SignInAnswer>('/auth/login', { email, password, remember }));
    // Signed in with the password alone: they have no second step yet, so the next screen offers it.
    if (!done.twoStep) twoStepPrompt.raise();
    return done;
  };

  /** Cleaners and technicians given app access on HR > Employees: employee ID (EMP-001) and 6-digit PIN. */
  const loginPin = async (employeeId: string, pin: string, remember: boolean) =>
    finish(await api.post<SignInAnswer>('/auth/login-pin', { employeeId, pin, remember }));

  /** The second step: a code from the authenticator app or a backup code. */
  const verifyCode = async (challenge: string, code: string, remember: boolean) =>
    finish(await api.post<SignInAnswer>('/auth/login-2fa', { challenge, code, remember }));

  const logout = async () => {
    // Asked here, not on the move below: clearing the user removes the form that would ask.
    if (!await confirmLeaving()) return;
    // Cleaners, technicians and Renovation staff go back to their own door (/portal opens the PIN sign-in), the office to /.
    const worker = isFieldRole(user?.role);
    try { await api.post('/auth/logout'); } catch (e) { if (!(e instanceof ApiFailure)) throw e; }
    await clearEngineFrame();
    setUser(null);
    // Cached reads are kept per browser, not per person: the next person on a shared phone or desk must not see them.
    invalidateCachePrefix('');
    clearSnapshots();
    forgetEngineSignIn();
    dropAllKept();
    go(worker ? '/portal' : '/');
  };

  /** Throws with the server's plain-language reason when no reset email went out (no account, switched off,
   *  too many requests, email not set up); the login screen shows that message. */
  const requestReset = async (email: string) => {
    await api.post('/auth/forgot-password', { email });
  };

  const changePassword = async (password: string) => {
    await api.post('/auth/change-password', { password });
    await refresh();
  };

  /** Completes the emailed reset link: verifies the token server-side and, on
   *  success, signs the person straight in — same shape as login(). */
  const resetPassword = async (token: string, password: string) =>
    finish(await api.post<SignInAnswer>('/auth/reset-password', { token, password }));

  /** Checked the moment a reset link opens, before anyone types a password —
   *  an already-used or expired token otherwise renders an identical form and
   *  only reveals the problem after a submit. Throws (ApiFailure) when invalid. */
  const checkResetToken = (token: string) => api.get<{ employeeId: string | null }>('/auth/reset-password', { token });

  const requestPin = (employeeId: string, toOffice?: boolean) => api.post<PinHelp>('/auth/forgot-pin', { employeeId, toOffice });

  /**
   * Permission strings arrive from the server as `resource:action` — built from
   * permissions.json. The client only uses them to decide what to render; the
   * server enforces independently on every request.
   */
  const can = (resource: string, action: string) => {
    if (import.meta.env.DEV && user?.id === 'dev-admin') return true;
    return !!user?.permissions?.includes(`${resource}:${action}`);
  };

  return (
    <Ctx.Provider value={{ user, loading, login, loginPin, verifyCode, logout, requestReset, changePassword, resetPassword, checkResetToken, requestPin, can, refresh }}>
      {children}
    </Ctx.Provider>
  );
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
