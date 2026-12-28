import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, tokenStore, passStore, onUnauthorized } from "../api/client";
import { clearAll as clearApiCache } from "../api/cache";
import { queryClient } from "../lib/queryClient";
import { clearQuerySnapshots } from "../lib/query-persist";
import { subscribeAuthTokenChange } from "../lib/authToken";
import {
  bindBrowserStorageIdentity,
  clearBrowserStorageIdentity,
} from "../lib/storageIdentity";
import { clearAllScmHandoffs } from "../lib/scmHandoffStorage";
import { claimTransientStorage } from "../lib/transientOwner";
import { writeRememberedEmail } from "../lib/rememberedEmail";
import { hydrateTableLayouts } from "../lib/tableLayouts";
import { forgetNativeSession, rememberNativeSession } from "../lib/nativeSession";

function storeSessionPass(res: unknown, persistent?: boolean): void {
  const sp = (res as { session_pass?: string } | null)?.session_pass;
  if (sp) passStore.set(sp, persistent);
}
import { registerNativePush, unregisterNativePush } from "../lib/nativePush";
import type { AccessLevel, AuthUser } from "../types";

/**
 * A new sign-in must never inherit the previous session's cached reads.
 * Identity scopes almost every response (own-vs-downline SO rows, finance
 * fields, page access), but no cache key carries the user — so ['mfg-sales-
 * orders','all'] is the SAME key for an admin and a restricted rep. Signing out
 * reloads (see logout), which covers the common path; this covers every other
 * way a session ends without one — most importantly a 401 expiry, where forcing
 * a reload would throw away whatever the user was typing.
 *
 * Called at the moment a token is accepted and BEFORE /auth/me resolves, which
 * is the safe window: the login screen is the only thing mounted, so clear()
 * cannot race a live observer into an immediate refetch.
 */
function resetMemoryCaches(): void {
  queryClient.clear();
  clearApiCache();
}

/**
 * Everything a session may take with it when it ends: transient nav handoffs,
 * the bound storage identity, in-memory caches and the persisted query
 * snapshots.
 *
 * It does NOT take the durable payment-retry intents. Those are payments the
 * operator has already collected and the server has not accepted yet; a 401 is
 * a routine event (a 7-day session simply expired) and must never be the reason
 * money collected at the counter stops existing. clearAllScmHandoffs leaves
 * them alone by design — see lib/scmHandoffStorage.
 */
function resetSessionCaches(): void {
  clearAllScmHandoffs();
  clearBrowserStorageIdentity();
  resetMemoryCaches();
  clearQuerySnapshots();
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  hasUsers: boolean | null;
}

export type LoginResult = { kind: "ok" } | { kind: "totp"; challenge: string };

interface AuthContextValue extends AuthState {
  login: (email: string, password: string, remember?: boolean) => Promise<LoginResult>;
  verifyTotpLogin: (challenge: string, code: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  bootstrap: (email: string, name: string, password: string) => Promise<void>;
  acceptInvite: (token: string, name: string, password: string) => Promise<void>;
  can: (perm: string) => boolean;
  canAny: (perms: readonly string[]) => boolean;
  canAll: (perms: readonly string[]) => boolean;
  pageAccess: (page: string) => AccessLevel;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    loading: true,
    hasUsers: null,
  });

  const fetchMe = useCallback(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await api.get<{ user: AuthUser }>("/api/auth/me");
        bindBrowserStorageIdentity(res.user.id);
        claimTransientStorage(res.user.id);
        setState((prev) => ({ ...prev, user: res.user, loading: false }));
        return;
      } catch (e) {
        if ((e as { status?: number })?.status === 401) {
          tokenStore.clear();
          resetSessionCaches();
          setState((prev) => ({ ...prev, user: null, loading: false }));
          return;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        setState((prev) => ({ ...prev, loading: false }));
        return;
      }
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await api.get<{ has_users: boolean }>("/api/auth/status");
      setState((prev) => ({ ...prev, hasUsers: res.has_users }));
    } catch {
      setState((prev) => ({ ...prev, hasUsers: null }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = tokenStore.get();
      if (!token) {
        await fetchStatus();
        if (cancelled) return;
        setState((prev) => ({ ...prev, loading: false }));
        return;
      }
      await Promise.all([fetchStatus(), fetchMe()]);
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchMe, fetchStatus]);

  useEffect(() => {
    if (!state.user) return;
    void hydrateTableLayouts();
  }, [state.user?.id]);

  useEffect(() => {
    return onUnauthorized(() => {
      tokenStore.clear();
      resetSessionCaches();
      setState((prev) => ({ ...prev, user: null }));
    });
  }, []);

  useEffect(() => {
    let reloading = false;
    return subscribeAuthTokenChange((_token, source) => {
      if (source !== "storage" || reloading) return;
      reloading = true;
      clearAllScmHandoffs();
      clearBrowserStorageIdentity();
      resetSessionCaches();
      setState((prev) => ({ ...prev, user: null, loading: true }));
      window.location.reload();
    });
  }, []);

  const login = useCallback(
    async (email: string, password: string, remember = true): Promise<LoginResult> => {
      const res = await api.post<{ token?: string; totp_required?: boolean; challenge?: string }>(
        "/api/auth/login",
        { email, password, remember },
      );
      // Remember the account (email ONLY, never the password) so the login screen
      // pre-fills it next time — or forget it when Remember me is unchecked.
      try {
        writeRememberedEmail(remember ? email : null);
      } catch { /* storage disabled (private mode) — non-fatal */ }
      if (res.totp_required && res.challenge) {
        return { kind: "totp", challenge: res.challenge };
      }
      resetSessionCaches();
      tokenStore.set(res.token!, remember);
      storeSessionPass(res, remember);
      rememberNativeSession(res.token!);
      void registerNativePush();
      await fetchMe();
      await fetchStatus();
      return { kind: "ok" };
    },
    [fetchMe, fetchStatus]
  );

  const verifyTotpLogin = useCallback(
    async (challenge: string, code: string, remember = true) => {
      const res = await api.post<{ token: string }>("/api/auth/totp/login", {
        challenge,
        code,
      });
      resetSessionCaches();
      tokenStore.set(res.token, remember);
      storeSessionPass(res, remember);
      rememberNativeSession(res.token);
      void registerNativePush();
      await fetchMe();
      await fetchStatus();
    },
    [fetchMe, fetchStatus]
  );

  const bootstrap = useCallback(
    async (email: string, name: string, password: string) => {
      const res = await api.post<{ token: string }>("/api/auth/bootstrap", {
        email,
        name,
        password,
      });
      tokenStore.set(res.token);
      storeSessionPass(res);
      await fetchMe();
      await fetchStatus();
    },
    [fetchMe, fetchStatus]
  );

  const acceptInvite = useCallback(
    async (token: string, name: string, password: string) => {
      const res = await api.post<{ token: string }>("/api/auth/accept-invite", {
        token,
        name,
        password,
      });
      resetSessionCaches();
      tokenStore.set(res.token);
      storeSessionPass(res);
      await fetchMe();
      await fetchStatus();
    },
    [fetchMe, fetchStatus]
  );

  const logout = useCallback(async () => {
    /* BEFORE the token is cleared — the server delete needs the session. A
       signed-out phone must stop receiving work notifications. No-op off the
       app. */
    unregisterNativePush();
    try {
      await api.post("/api/auth/logout");
    } catch {
      // silent-write-ok: the local token is cleared either way. Reporting a
      // failed server-side session delete would only argue with a person who
      // has already left, and it must never keep them signed in.
    }
    tokenStore.clear();
    /* The Keychain vault is NOT flag-gated here, on purpose: if the biometric
       flag is turned off while a session is already saved, signing out must
       still erase it. Gating would strand a live token in the Keychain of a
       phone whose user believes they have signed out. No-op off the app. */
    forgetNativeSession();
    resetSessionCaches();
    // Signing out is an identity-context change, and identity scopes every read
    // (own-vs-downline SO rows, finance fields, page access). Nothing from the
    // outgoing user may survive into the next sign-in. A logout is an SPA state
    // change with NO page reload, so both in-memory caches — react-query
    // (gcTime 30min) and the api/cache Map — otherwise persist straight through
    // it: signing out of an admin account and back in as a restricted one served
    // the admin's cached rows on first paint, which the scoped refetch then
    // removed (the render-then-hide the owner reported). Reload for the same
    // reason the company switcher does (see components/TopNavbar.tsx): clearing
    // in place can't guarantee it — react-query keys carry no identity and
    // queryClient.clear() doesn't re-trigger a mounted observer. A full reboot
    // is the only bulletproof cut, and sign-out is a deliberate, terminal action
    // where the cost is irrelevant.
    window.location.reload();
  }, []);

  const permSet = useMemo(
    () => new Set(state.user?.permissions ?? []),
    [state.user?.permissions],
  );

  const can = useCallback(
    (perm: string) => permSet.has("*") || permSet.has(perm),
    [permSet],
  );

  const canAny = useCallback(
    (perms: readonly string[]) => {
      if (permSet.has("*")) return true;
      for (const p of perms) if (permSet.has(p)) return true;
      return false;
    },
    [permSet],
  );

  const canAll = useCallback(
    (perms: readonly string[]) => {
      if (permSet.has("*")) return true;
      for (const p of perms) if (!permSet.has(p)) return false;
      return true;
    },
    [permSet],
  );

  const pageAccess = useCallback(
    (page: string): AccessLevel => {
      if (permSet.has("*")) return "full";
      return (state.user?.page_access?.[page] ?? "none") as AccessLevel;
    },
    [permSet, state.user?.page_access],
  );

  const reload = useCallback(async () => {
    await fetchMe();
  }, [fetchMe]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login,
      verifyTotpLogin,
      logout,
      bootstrap,
      acceptInvite,
      can,
      canAny,
      canAll,
      pageAccess,
      reload,
    }),
    [
      state,
      login,
      verifyTotpLogin,
      logout,
      bootstrap,
      acceptInvite,
      can,
      canAny,
      canAll,
      pageAccess,
      reload,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
