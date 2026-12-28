const MARKER = 'dt:sort-reset:2026-08-05';
const SORT_PREFIX = 'dt:sort:';

export function clearStaleTableSorts(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    if (localStorage.getItem(MARKER)) return 0;

    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(SORT_PREFIX)) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);

    localStorage.setItem(MARKER, '1');
    return doomed.length;
  } catch {
    return 0;
  }
}
