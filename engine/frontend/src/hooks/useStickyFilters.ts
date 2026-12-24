import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { identityStorageKey } from "../lib/storageIdentity";

export function useStickyFilters(
  scope: string,
  keys?: readonly string[]
): ReturnType<typeof useSearchParams> {
  const [params, setParams] = useSearchParams();
  const storageKey = identityStorageKey(`filters:${scope}`);
  const restored = useRef(false);

  function pluck(src: URLSearchParams): URLSearchParams {
    if (!keys) return new URLSearchParams(src);
    const out = new URLSearchParams();
    for (const k of keys) {
      const v = src.get(k);
      if (v !== null && v !== "") out.set(k, v);
    }
    return out;
  }

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const current = pluck(params);
    if (current.toString() !== "") return;
    try {
      if (!storageKey) return;
      localStorage.removeItem(storageKey);
      const saved = sessionStorage.getItem(storageKey);
      if (!saved) return;
      const next = pluck(new URLSearchParams(saved));
      if (next.toString() === "") return;
      const merged = new URLSearchParams(params);
      for (const [k, v] of next) merged.set(k, v);
      setParams(merged, { replace: true });
    } catch {
      // Storage unavailable — silent no-op.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      if (!storageKey) return;
      const snap = pluck(params).toString();
      if (snap === "") sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, snap);
    } catch {
      // ignore quota / privacy errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  return [params, setParams];
}
