// The pages this browser tab has open, as a row of tabs under the top bar (chew, 20 Nov 2026: like the 2990 system's
// "Payment Backdate Requests | Finance | Payment Requests | Sales report" strip). Each page is one tab, named as the top
// bar names it; the same page with another filter or tab (?query) keeps its one tab and the last query. A tab is closed
// with its x; past MAX the one used longest ago goes. sessionStorage, per browser tab, like the browser's own tabs.

export interface PageTab { path: string; title: string; at: number }

export const PAGE_TABS_KEY = 'conts.pageTabs.v1';
export const MAX_TABS = 12;

/** The page a tab stands for: the path without its query or hash, no trailing slash. */
export const pageOf = (p: string) => p.split('?')[0]!.split('#')[0]!.replace(/(.)\/+$/, '$1');

/** A Finance page (finance, 11 Dec 2026: no open-page tabs in the Finance module): its address is under /finance or
 *  /supply/finance. It shows no tab row and is not kept as a tab. */
export const isFinancePage = (path: string): boolean => /^\/(supply\/)?finance(\/|$)/.test(pageOf(path));

/** Which tab a path belongs to. The Supply menu opens the same pages under /supply ("/supply/finance/payment-vouchers"
 *  is "/finance/payment-vouchers", "/supply/my-claims" is "/my-claims"), so one page is one tab whichever menu opened
 *  it (finance, 9 Dec 2026: Payment vouchers, AP invoices and My claims each showed twice). */
export const tabKey = (p: string) => pageOf(p).replace(/^\/supply(?=\/)/, '');

/** One tab per page: a row saved before tabKey (both menus' copies) keeps the one used last, where the first stood. */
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

/** Whose row this is: snapshotOwner (lib/snapshots.ts), so the person and their rights. */
export const PAGE_TABS_OWNER_KEY = 'conts.pageTabs.owner.v1';

/** The row belongs to whoever opened it. When someone else signs in on this browser tab, or the same person with other
 *  rights, the row starts empty, so nobody is handed pages they cannot open (experience walk, 25 Dec 2026: a
 *  salesperson signing in after management got management's tabs and an "Access denied" page). */
export function claimTabs(owner: string) {
  try {
    if (sessionStorage.getItem(PAGE_TABS_OWNER_KEY) === owner) return;
    sessionStorage.removeItem(PAGE_TABS_KEY);
    sessionStorage.setItem(PAGE_TABS_OWNER_KEY, owner);
  } catch { /* storage blocked: the row lives for this page only */ }
}

const RECORD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const parentOf = (page: string) => page.slice(0, page.lastIndexOf('/'));
const lastPart = (page: string) => page.slice(page.lastIndexOf('/') + 1);

/** The document number a record's address ends with ("TC-PO-2612-272"), or null for a list, a sub-page or an id. */
export function documentNo(path: string): string | null {
  const last = lastPart(pageOf(path));
  return /^[A-Z0-9]+(-[A-Z0-9]+)*-\d+$/.test(last) && !RECORD_ID.test(last) ? last : null;
}

/** The row after the address of the open record went from its id to its document number (a supply chain record opens by
 *  id, then shows its number): the id's tab becomes the number's, so one record is one tab. */
export function renameRecord(tabs: PageTab[], from: string, to: string): PageTab[] {
  const [a, b] = [tabKey(from), tabKey(to)];
  if (!RECORD_ID.test(lastPart(a)) || !documentNo(b) || parentOf(a) !== parentOf(b)) return tabs;
  if (tabs.some(t => tabKey(t.path) === b)) return tabs.filter(t => tabKey(t.path) !== a);
  return tabs.map(t => (tabKey(t.path) === a ? { ...t, path: to } : t));
}

/** The row after visiting `path`: its page's tab takes the new query and title where it stands, or a new tab goes on
 *  the end; past MAX the tab used longest ago (never this one) goes. */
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

/** The row after the frame said its record at `enginePath` was not found: a tab whose address opens that record
 *  through `?engine=` (a menu tab that keeps its last query) goes back to the menu's list (experience walk W8-42). */
export function forgetEngineRecord(tabs: PageTab[], menu: string, enginePath: string): PageTab[] {
  return tabs.map(t => {
    if (tabKey(t.path) !== tabKey(menu)) return t;
    const q = t.path.split('?')[1]?.split('#')[0];
    return q !== undefined && new URLSearchParams(q).get('engine') === enginePath ? { ...t, path: menu } : t;
  });
}

/** The row without `path`'s tab, and where to go when it was the open one: the tab to its right, else to its left. */
export function close(tabs: PageTab[], path: string, current: string): { tabs: PageTab[]; go: string | null } {
  const page = tabKey(path);
  const i = tabs.findIndex(t => tabKey(t.path) === page);
  if (i < 0) return { tabs, go: null };
  const rest = tabs.filter((_, j) => j !== i);
  if (tabKey(current) !== page) return { tabs: rest, go: null };
  const to = rest[i] ?? rest[i - 1] ?? null;
  return { tabs: rest, go: to ? to.path : '/' };
}
