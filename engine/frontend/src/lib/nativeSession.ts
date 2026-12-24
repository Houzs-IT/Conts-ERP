import { readAuthToken, writeAuthToken } from "./authToken";

const KEYCHAIN_SERVER = "erp.houzscentury.com";

export const BIOMETRIC_FLAG_KEY = "native:biometric-session";

type Credentials = { username: string; password: string };

type BiometricPlugin = {
  isAvailable(): Promise<{ isAvailable: boolean; biometryType?: number }>;
  verifyIdentity(opts: { reason?: string; title?: string; subtitle?: string; description?: string }): Promise<void>;
  getCredentials(opts: { server: string }): Promise<Credentials>;
  setCredentials(opts: { username: string; password: string; server: string }): Promise<void>;
  deleteCredentials(opts: { server: string }): Promise<void>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  Plugins?: { NativeBiometric?: BiometricPlugin };
};

const cap = (): CapacitorGlobal | undefined =>
  (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

const plugin = (): BiometricPlugin | undefined => {
  try {
    if (cap()?.isNativePlatform?.() !== true) return undefined;
    return cap()?.Plugins?.NativeBiometric;
  } catch {
    return undefined;
  }
};

export function biometricSessionEnabled(): boolean {
  try {
    return localStorage.getItem(BIOMETRIC_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function setBiometricSessionEnabled(on: boolean): void {
  try {
    if (on) localStorage.setItem(BIOMETRIC_FLAG_KEY, "1");
    else localStorage.removeItem(BIOMETRIC_FLAG_KEY);
  } catch { /* private mode — the feature simply stays off */ }
}

export async function nativeBiometricSupported(): Promise<boolean> {
  const p = plugin();
  if (!p) return false;
  try {
    return (await p.isAvailable()).isAvailable === true;
  } catch {
    return false;
  }
}

export async function biometricAvailable(): Promise<boolean> {
  const p = plugin();
  if (!p || !biometricSessionEnabled()) return false;
  try {
    return (await p.isAvailable()).isAvailable === true;
  } catch {
    return false;
  }
}

export async function restoreNativeSession(): Promise<boolean> {
  try {
    const p = plugin();
    if (!p || !biometricSessionEnabled()) return false;

    // A token already present wins: a fresh login, an SSO hand-off or a
    // view-as token must not be overwritten by a stale vault entry.
    if (readAuthToken()) return false;

    if ((await p.isAvailable()).isAvailable !== true) return false;

    await p.verifyIdentity({
      reason: "Unlock The Conts ERP",
      title: "Unlock The Conts ERP",
      subtitle: "",
      description: "Use Face ID or your fingerprint to continue where you left off.",
    });

    const creds = await p.getCredentials({ server: KEYCHAIN_SERVER });
    const token = creds?.password ?? "";
    if (!token) return false;

    writeAuthToken(token, true);
    return true;
  } catch {
    return false;
  }
}

export function rememberNativeSession(token: string, username = "session"): void {
  const p = plugin();
  if (!p || !biometricSessionEnabled() || !token) return;
  void p.setCredentials({ username, password: token, server: KEYCHAIN_SERVER }).catch(() => {});
}

/**
 * Clear the vault on logout.
 *
 * NOT flag-gated, and deliberately: if the flag is turned off while a session is
 * already saved, logout must still erase it. A gate here would strand a live
 * token in the Keychain of a phone whose user believes they have signed out.
 */
export function forgetNativeSession(): void {
  const p = plugin();
  if (!p) return;
  void p.deleteCredentials({ server: KEYCHAIN_SERVER }).catch(() => {});
}
