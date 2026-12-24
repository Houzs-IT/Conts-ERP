import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export type ColFilters = Record<string, string[]>;

export function serializeUrlColFilters(filters: ColFilters): string | null {
  const active = Object.entries(filters).filter(([, v]) => v.length > 0);
  return active.length > 0 ? JSON.stringify(Object.fromEntries(active)) : null;
}

export function parseUrlColFilters(raw: string | null): ColFilters | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: ColFilters = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string")) out[k] = v as string[];
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function UrlFilterResync({ param, value }: { param: string; value: string | null }) {
  const { search } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const url = new URL(window.location.href);
    if (url.searchParams.get(param) === value) return;
    if (value) url.searchParams.set(param, value);
    else url.searchParams.delete(param);
    window.history.replaceState(window.history.state, "", url);
  }, [search, param, value]);
  return null;
}
