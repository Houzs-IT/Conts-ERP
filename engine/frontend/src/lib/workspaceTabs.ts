import { getBrowserStorageIdentity } from "./storageIdentity";
import { resolveAlias } from "./routeAliases";

export const WORKSPACE_TABS_KEY = "houzs.workspaceTabs.v1";

export interface WorkspaceTab {
  id: string;
  href: string;
}

export interface WorkspaceTabsSnapshot {
  tabs: readonly WorkspaceTab[];
  activeId: string | null;
}

interface StoredBlob {
  user: number | null;
  company: number | null;
  tabs: WorkspaceTab[];
  activeId: string | null;
  nextId: number;
}

let state: StoredBlob | null = null;
let snapshot: WorkspaceTabsSnapshot = { tabs: [], activeId: null };

type Listener = () => void;
const listeners = new Set<Listener>();

function emit(): void {
  for (const fn of listeners) fn();
}

function refreshSnapshot(): void {
  snapshot = { tabs: state?.tabs ?? [], activeId: state?.activeId ?? null };
}

const OPEN_INTENT_TTL_MS = 1500;
let openIntent: { at: number; doc: boolean } | null = null;

export function markWorkspaceOpenIntent(doc = false): void {
  openIntent = { at: Date.now(), doc };
}

function consumeOpenIntent(): { doc: boolean } | null {
  const pending = openIntent;
  openIntent = null;
  return pending !== null && Date.now() - pending.at <= OPEN_INTENT_TTL_MS ? pending : null;
}

function canonicalPath(pathname: string): string {
  const bare = (pathname || "/").split("?")[0].split("#")[0];
  const trimmed = bare.length > 1 && bare.endsWith("/") ? bare.slice(0, -1) : bare;
  return resolveAlias(trimmed) ?? trimmed;
}

export function sectionKeyFor(pathname: string): string {
  const path = canonicalPath(pathname);
  if (path === "/") return "/";
  const segs = path.split("/").filter(Boolean);
  if (segs[0] === "scm") {
    if (segs.length === 1) return "/scm";
    if ((segs[1] === "reports" || segs[1] === "hr") && segs[2]) {
      return `/scm/${segs[1]}/${segs[2]}`;
    }
    return `/scm/${segs[1]}`;
  }
  if (segs[0] === "reports" && segs[1]) return `/reports/${segs[1]}`;
  return `/${segs[0]}`;
}

export { labelForPath as workspaceTabLabel } from "./routeLabels";

const validTab = (value: unknown): value is WorkspaceTab => {
  if (!value || typeof value !== "object") return false;
  const t = value as Partial<WorkspaceTab>;
  return (
    typeof t.id === "string" &&
    /^t\d+$/.test(t.id) &&
    typeof t.href === "string" &&
    /^\/(?!\/)/.test(t.href)
  );
};

function readStored(): StoredBlob | null {
  try {
    const raw = sessionStorage.getItem(WORKSPACE_TABS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const blob = parsed as Partial<StoredBlob>;
    const user = typeof blob.user === "number" && Number.isFinite(blob.user) ? blob.user : null;
    const company =
      typeof blob.company === "number" && Number.isFinite(blob.company) ? blob.company : null;
    const tabs = Array.isArray(blob.tabs) ? blob.tabs.filter(validTab) : [];
    const seen = new Set<string>();
    const deduped = tabs.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
    const activeId =
      typeof blob.activeId === "string" && deduped.some((t) => t.id === blob.activeId)
        ? blob.activeId
        : null;
    const maxId = deduped.reduce((m, t) => Math.max(m, Number(t.id.slice(1))), 0);
    const nextId =
      typeof blob.nextId === "number" && Number.isFinite(blob.nextId) && blob.nextId > maxId
        ? Math.floor(blob.nextId)
        : maxId + 1;
    return { user, company, tabs: deduped, activeId, nextId };
  } catch {
    return null;
  }
}

function persist(): void {
  try {
    if (state === null || state.tabs.length === 0) sessionStorage.removeItem(WORKSPACE_TABS_KEY);
    else sessionStorage.setItem(WORKSPACE_TABS_KEY, JSON.stringify(state));
  } catch {
    // Storage disabled (private mode): the strip still works in memory;
    // only reload restore is lost.
  }
}

/** Who this strip belongs to right now. Identity binds when /auth/me resolves
 *  (before the authed Layout mounts), so by the time tabs are recorded this is
 *  normally known; `null`s cover the brief pre-bind window and are claimed by
 *  the first bound identity — same-tab, same-session, so they can only be the
 *  same person (mirrors the ownerless-pick rule in lib/activeCompany.ts). */
function currentIdentity(): { user: number | null; company: number | null } {
  const id = getBrowserStorageIdentity();
  return { user: id?.userId ?? null, company: id?.companyId ?? null };
}

function ensureLoaded(): StoredBlob {
  const identity = currentIdentity();
  if (state === null) {
    const stored = readStored();
    if (
      stored &&
      (stored.user === null || identity.user === null || stored.user === identity.user) &&
      (stored.company === null || identity.company === null || stored.company === identity.company)
    ) {
      state = stored;
    } else {
      state = { ...identity, tabs: [], activeId: null, nextId: 1 };
      if (stored) persist();
    }
    refreshSnapshot();
  }
  if (identity.user !== null) {
    if (state.user === null) {
      state = { ...state, ...identity };
      persist();
    } else if (state.user !== identity.user || state.company !== identity.company) {
      state = { ...identity, tabs: [], activeId: null, nextId: 1 };
      persist();
      refreshSnapshot();
    }
  }
  return state;
}

export function getWorkspaceTabsSnapshot(): WorkspaceTabsSnapshot {
  ensureLoaded();
  return snapshot;
}

export function subscribeWorkspaceTabs(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function recordWorkspaceVisit(pathname: string, search: string): void {
  const s = ensureLoaded();
  const href = `${canonicalPath(pathname)}${search || ""}`;
  const intent = consumeOpenIntent();

  if (s.tabs.length === 0) {
    const id = `t${s.nextId}`;
    state = { ...s, tabs: [{ id, href }], activeId: id, nextId: s.nextId + 1 };
  } else if (intent) {
    const section = sectionKeyFor(pathname);
    const existing = intent.doc
      ? s.tabs.find((t) => t.href === href)
      : s.tabs.find((t) => sectionKeyFor(t.href) === section);
    if (existing) {
      if (existing.href === href && s.activeId === existing.id) return;
      state = {
        ...s,
        tabs: s.tabs.map((t) => (t.id === existing.id ? { ...t, href } : t)),
        activeId: existing.id,
      };
    } else {
      const id = `t${s.nextId}`;
      state = { ...s, tabs: [...s.tabs, { id, href }], activeId: id, nextId: s.nextId + 1 };
    }
  } else {
    const active = s.tabs.find((t) => t.id === s.activeId) ?? null;
    if (active === null) {
      const id = `t${s.nextId}`;
      state = { ...s, tabs: [...s.tabs, { id, href }], activeId: id, nextId: s.nextId + 1 };
    } else {
      if (active.href === href) return;
      state = {
        ...s,
        tabs: s.tabs.map((t) => (t.id === active.id ? { ...t, href } : t)),
      };
    }
  }
  persist();
  refreshSnapshot();
  emit();
}

export function activateWorkspaceTab(id: string): string | null {
  const s = ensureLoaded();
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab) return null;
  if (s.activeId !== id) {
    state = { ...s, activeId: id };
    persist();
    refreshSnapshot();
    emit();
  }
  return tab.href;
}

export function moveWorkspaceTab(id: string, toIndex: number): void {
  const s = ensureLoaded();
  const from = s.tabs.findIndex((t) => t.id === id);
  if (from === -1) return;
  const to = Math.max(0, Math.min(s.tabs.length - 1, Math.floor(toIndex)));
  if (to === from) return;
  const tabs = [...s.tabs];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to, 0, moved);
  state = { ...s, tabs };
  persist();
  refreshSnapshot();
  emit();
}

export function closeWorkspaceTab(id: string): { navigateTo: string | null } {
  const s = ensureLoaded();
  const index = s.tabs.findIndex((t) => t.id === id);
  if (index === -1) return { navigateTo: null };
  const wasActive = s.activeId === id;
  const tabs = s.tabs.filter((t) => t.id !== id);
  const neighbour = wasActive ? tabs[index - 1] ?? tabs[index] ?? null : null;
  state = {
    ...s,
    tabs,
    activeId: wasActive ? neighbour?.id ?? null : s.activeId,
  };
  persist();
  refreshSnapshot();
  emit();
  if (!wasActive) return { navigateTo: null };
  return { navigateTo: neighbour ? neighbour.href : "/" };
}

export function resetWorkspaceTabsForTests(): void {
  state = null;
  openIntent = null;
  snapshot = { tabs: [], activeId: null };
}
