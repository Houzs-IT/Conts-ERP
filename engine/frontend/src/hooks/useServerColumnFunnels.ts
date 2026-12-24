import { useRef, useState } from 'react';

export type ColFilters = Record<string, string[] | undefined>;

export function funnelValues(colFilters: ColFilters, key: string): string[] | undefined {
  const v = colFilters[key];
  return v && v.length > 0 ? v : undefined;
}

export function funnelTicked(colFilters: ColFilters, key: string): string[] | undefined {
  const v = (colFilters[key] ?? []).filter((x) => !x.startsWith('\u0001'));
  return v.length > 0 ? v : undefined;
}

export function useServerColumnFunnels<F extends Record<string, string[] | string | undefined>>(
  map: (colFilters: ColFilters) => F,
  onChange: () => void,
): { serverFunnels: F; onColFiltersChange: (colFilters: ColFilters) => void } {
  const [serverFunnels, setServerFunnels] = useState<F>(() => map({}));
  const syncedRef = useRef(false);
  const sigRef = useRef('');
  const onColFiltersChange = (colFilters: ColFilters) => {
    const next = map(colFilters);
    const sig = JSON.stringify(next);
    if (sig === sigRef.current) return;
    sigRef.current = sig;
    setServerFunnels(next);
    if (!syncedRef.current) { syncedRef.current = true; return; }
    onChange();
  };
  return { serverFunnels, onColFiltersChange };
}
