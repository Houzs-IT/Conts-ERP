import { useCallback, useEffect, useRef, useState } from "react";

export type ColFilters = Record<string, string[]>;

const store = new Map<string, ColFilters>();

export function primeInVisitColFilters(idKey: string, filters: ColFilters): void {
  store.set(idKey, filters);
}
export function resetInVisitColFilters(): void {
  store.clear();
}

export function useInVisitColFilters(
  idKey: string,
): [ColFilters, (v: ColFilters | ((prev: ColFilters) => ColFilters)) => void] {
  const [value, setValue] = useState<ColFilters>(() => store.get(idKey) ?? {});

  const keyRef = useRef(idKey);
  useEffect(() => {
    if (keyRef.current !== idKey) {
      keyRef.current = idKey;
      setValue(store.get(idKey) ?? {});
      return;
    }
    if (Object.keys(value).length === 0) store.delete(idKey);
    else store.set(idKey, value);
  }, [idKey, value]);

  const update = useCallback(
    (v: ColFilters | ((prev: ColFilters) => ColFilters)) =>
      setValue((prev) => (typeof v === "function" ? (v as (p: ColFilters) => ColFilters)(prev) : v)),
    [],
  );

  return [value, update];
}

const searches = new Map<string, string>();
export function readInVisitSearch(key: string): string { return searches.get(key) ?? ""; }
export function writeInVisitSearch(key: string, q: string): void { if (q) searches.set(key, q); else searches.delete(key); }
export function resetInVisitSearches(): void { searches.clear(); }
