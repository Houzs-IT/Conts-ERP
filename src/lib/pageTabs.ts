export interface PageTab { path: string; title: string; at: number }

export const PAGE_TABS_KEY = 'conts.pageTabs.v1';
export const MAX_TABS = 12;

export const pageOf = (p: string) => p.split('?')[0]!.split('#')[0]!.replace(/(.)\/+$/, '$1');

export const isFinancePage = (path: string): boolean => /^\/(supply\/)?finance(\/|$)/.test(pageOf(path));

export const tabKey = (p: string) => pageOf(p).replace(/^\/supply(?=\/)/, '');

export function dedupe(tabs: PageTab[]): PageTab[] {
  const last = new Map<string, PageTab>();
  for (const t of tabs) {
    const k = tabKey(t.path);
    const had = last.get(k);
    if (!had || t.at >= had.at) last.set(k, t);
  }
  const seen = new Set<string>();
  return tabs.flatMap(t => {
    const k = tabKey(t.path);
    if (seen.has(k)) return [];
    seen.add(k);
    return [last.get(k)!];
  });
}

export function readTabs(): PageTab[] {
  try {
    const raw = sessionStorage.getItem(PAGE_TABS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v)
      ? dedupe(v.filter((t): t is PageTab => !!t && typeof t.path === 'string' && t.path.startsWith('/') && !t.path.startsWith('//') && typeof t.title === 'string')
        .map(t => ({ path: t.path, title: t.title, at: Number(t.at) || 0 })))
      : [];
  } catch {
    return [];
  }
}

export function writeTabs(tabs: PageTab[]) {
  try { sessionStorage.setItem(PAGE_TABS_KEY, JSON.stringify(tabs)); } catch { /* storage blocked: the row lives for this page only */ }
}

export function visit(tabs: PageTab[], path: string, title: string, now: number): PageTab[] {
  const page = tabKey(path);
  const i = tabs.findIndex(t => tabKey(t.path) === page);
  let next = i >= 0 ? tabs.map((t, j) => (j === i ? { path, title: title || t.title, at: now } : t)) : [...tabs, { path, title, at: now }];
  while (next.length > MAX_TABS) {
    const oldest = next.reduce((o, t, j) => (tabKey(t.path) !== page && (o < 0 || t.at < next[o]!.at) ? j : o), -1);
    if (oldest < 0) break;
    next = next.filter((_, j) => j !== oldest);
  }
  return next;
}

export function close(tabs: PageTab[], path: string, current: string): { tabs: PageTab[]; go: string | null } {
  const page = tabKey(path);
  const i = tabs.findIndex(t => tabKey(t.path) === page);
  if (i < 0) return { tabs, go: null };
  const rest = tabs.filter((_, j) => j !== i);
  if (tabKey(current) !== page) return { tabs: rest, go: null };
  const to = rest[i] ?? rest[i - 1] ?? null;
  return { tabs: rest, go: to ? to.path : '/' };
}
