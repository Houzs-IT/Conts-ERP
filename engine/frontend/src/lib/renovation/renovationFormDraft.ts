import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'conts:reno-draft:';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 500;

export type StoredDraft<T> = { v: T; ts: number; version: number | null };

export function readDraft<T>(key: string, now = Date.now(), prefix = PREFIX): StoredDraft<T> | null {
  try {
    const raw = localStorage.getItem(prefix + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (!parsed || typeof parsed.ts !== 'number' || !('v' in parsed)) return null;
    if (now - parsed.ts > TTL_MS) { localStorage.removeItem(prefix + key); return null; }
    return parsed;
  } catch {
    return null;
  }
}

export function writeDraft<T>(key: string, value: T, version: number | null, prefix = PREFIX): void {
  try {
    localStorage.setItem(prefix + key, JSON.stringify({ v: value, ts: Date.now(), version } satisfies StoredDraft<T>));
  } catch {
    /* storage full or blocked: the draft is best-effort */
  }
}

export function clearDraft(key: string, prefix = PREFIX): void {
  try { localStorage.removeItem(prefix + key); } catch { /* ignore */ }
}

export function useRenovationDraft<T>(key: string | null, value: T, dirty: boolean, version: number | null, prefix = PREFIX) {
  const [offered, setOffered] = useState<StoredDraft<T> | null>(null);
  const [decided, setDecided] = useState(false);
  const clearedValue = useRef<{ v: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readFor = useRef<string | null>(null);

  useEffect(() => {
    if (key === readFor.current) return;
    readFor.current = key;
    setOffered(key ? readDraft<T>(key, Date.now(), prefix) : null);
    setDecided(false);
    clearedValue.current = null;
  }, [key, prefix]);

  const pending = offered !== null && !decided;

  useEffect(() => {
    if (!key || !dirty || pending) return;
    if (clearedValue.current && Object.is(clearedValue.current.v, value)) return;
    const t = setTimeout(() => writeDraft(key, value, version, prefix), SAVE_DELAY_MS);
    timer.current = t;
    return () => clearTimeout(t);
  }, [key, value, dirty, pending, version, prefix]);

  const latestValue = useRef(value);
  latestValue.current = value;
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (key) clearDraft(key, prefix);
    clearedValue.current = { v: latestValue.current };
    setOffered(null); setDecided(true);
  }, [key, prefix]);
  const answer = useCallback((restore: boolean) => {
    if (!restore && key) clearDraft(key, prefix);
    setDecided(true);
  }, [key, prefix]);

  return {
    offered: pending ? offered : null,
    stale: pending && offered!.version !== null && version !== null && offered!.version !== version,
    clear,
    answer,
  };
}
