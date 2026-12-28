import { useEffect, useLayoutEffect, useState } from 'react';

export function useMedia(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && 'matchMedia' in window ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || !('matchMedia' in window)) return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function useNow(ms = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function useWidthAtLeast(element: HTMLElement | null, minWidthPx: number): boolean {
  const [isWide, setIsWide] = useState(false);
  useLayoutEffect(() => {
    if (!element) return;
    setIsWide(element.clientWidth >= minWidthPx);
    const observer = new ResizeObserver(([entry]) => setIsWide(entry.contentRect.width >= minWidthPx));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, minWidthPx]);
  return isWide;
}
