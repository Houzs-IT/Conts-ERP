/** A screen chosen in memory only (the field app's Cleaning / Repairs switch, a list's tab or day) comes back after a
 *  new version loads. */
import { useEffect, useState } from 'react';

export const BEFORE_NEW_VERSION = 'conts:before-new-version';

const key = (name: string) => `conts-kept-${name}`;

export function keepForNewVersion(name: string, value: string): void {
  try { sessionStorage.setItem(key(name), value); } catch { /* storage blocked: then nothing reloads by itself either */ }
}

/** The value kept just before the reload. */
export function readKept(name: string): string | null {
  try { return sessionStorage.getItem(key(name)); } catch { return null; }
}

/** Once shown, it is not brought back again. */
export function dropKept(name: string): void {
  try { sessionStorage.removeItem(key(name)); } catch { /* storage blocked */ }
}

/** Signing out: the next person on this tab starts on their own screens. */
export function dropAllKept(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(key(''))) sessionStorage.removeItem(name);
    }
  } catch { /* storage blocked: nothing was kept */ }
}

/** useState for such a choice: kept just before a new version loads, and taken back once. */
export function useKept<T extends string>(name: string, initial: T) {
  const [value, setValue] = useState<T>(() => (readKept(name) as T | null) ?? initial);
  useEffect(() => {
    dropKept(name);
    const keep = () => keepForNewVersion(name, value);
    window.addEventListener(BEFORE_NEW_VERSION, keep);
    return () => window.removeEventListener(BEFORE_NEW_VERSION, keep);
  }, [name, value]);
  return [value, setValue] as const;
}
