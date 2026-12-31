/** A screen chosen in memory only (the field app's Cleaning / Repairs switch) comes back after a new version loads. */
export const BEFORE_NEW_VERSION = 'conts:before-new-version';

const key = (name: string) => `conts-kept-${name}`;

export function keepForNewVersion(name: string, value: string): void {
  try { sessionStorage.setItem(key(name), value); } catch { /* storage blocked: then nothing reloads by itself either */ }
}

/** The value kept just before the reload, handed out once. */
export function takeKept(name: string): string | null {
  try {
    const value = sessionStorage.getItem(key(name));
    sessionStorage.removeItem(key(name));
    return value;
  } catch { return null; }
}
