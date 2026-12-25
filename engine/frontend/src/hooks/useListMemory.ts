import { useCallback, useState } from 'react';

/* A list's search box, filters and tabs kept for the browser tab (owner, 25 Dec 2026: every list remembers what you
   searched when you open a record and come back, like the Quotations list). Session storage, so it clears when the
   tab closes; one key for every list, registered in lib/browserStorageRegistry.ts. */
export const LIST_MEMORY_KEY = 'conts.listMemory.v1';

type Memory = Record<string, unknown>;

function readAll(): Memory {
  try {
    const v = JSON.parse(sessionStorage.getItem(LIST_MEMORY_KEY) ?? 'null') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Memory) : {};
  } catch {
    return {};
  }
}

/** useState that survives leaving the page and coming back. `accept` rejects a stored value of the wrong shape (an
 *  old build, a renamed option), so the list then starts from `initial`. */
export function useListMemory<T>(list: string, field: string, initial: T, accept: (v: unknown) => v is T): [T, (v: T) => void] {
  const key = `${list}.${field}`;
  const [value, setValue] = useState<T>(() => {
    const stored = readAll()[key];
    return stored !== undefined && accept(stored) ? stored : initial;
  });
  const set = useCallback((v: T) => {
    setValue(v);
    try { sessionStorage.setItem(LIST_MEMORY_KEY, JSON.stringify({ ...readAll(), [key]: v })); } catch { /* storage off: the list just starts fresh next time */ }
  }, [key]);
  return [value, set];
}

export const isString = (v: unknown): v is string => typeof v === 'string';
export const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
export const oneOf = <T extends string>(...options: readonly T[]) => (v: unknown): v is T => typeof v === 'string' && (options as readonly string[]).includes(v);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A YYYY-MM month. */
export const isMonth = (v: unknown): v is string => typeof v === 'string' && MONTH.test(v);
/** A YYYY-MM month, or '' for every month. */
export const isMonthOrEmpty = (v: unknown): v is string => v === '' || isMonth(v);

/** Forget every list's remembered state (tests start each case clean). */
export function forgetListMemory(): void {
  try { sessionStorage.removeItem(LIST_MEMORY_KEY); } catch { /* no storage */ }
}
