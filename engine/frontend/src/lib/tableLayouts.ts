import { api } from "../api/client";
import { getActiveCompanyId } from "./activeCompany";
import {
  isSharedDataGridStorageKey,
  readDataGridLayout,
  writeDataGridLayout,
} from "../vendor/scm/components/dataGridLayoutStorage";

export interface StoredLayout {
  order: string[];
  hidden: string[];
  shown: string[];
  widths: Record<string, number>;
  pinned: string[];
  pinnedRight: string[];
  groupBy: string[];
}

export const EMPTY_LAYOUT: StoredLayout = {
  order: [],
  hidden: [],
  shown: [],
  widths: {},
  pinned: [],
  pinnedRight: [],
  groupBy: [],
};

export type LayoutFamily = "dt" | "dg";

export const DG_PREFIX = "dg:";

export const dataGridTableKey = (storageKey: string): string => `${DG_PREFIX}${storageKey}`;

const familyOf = (tableKey: string): LayoutFamily =>
  tableKey.startsWith(DG_PREFIX) ? "dg" : "dt";

export interface LayoutCompany {
  id: number;
  code: string;
  name: string;
}

export interface NamedLayout {
  id: number;
  name: string;
  layout: StoredLayout;
}

export interface LayoutSeed {
  id: string;
  label: string;
  layout: StoredLayout;
}

export interface TableLayoutsSnapshot {
  ready: boolean;
  companies: LayoutCompany[];
  activeCompanyId: number | null;
  canManageDefaults: boolean;
  /** May this user create / rename / delete layouts, and name the company
   *  default? Owner and Super Admin only — the "*" wildcard. */
  canManageLayouts: boolean;
  defaults: Record<string, Record<string, StoredLayout>>;
  defaultNames: Record<string, Record<string, string>>;
  myLayouts: Record<string, NamedLayout[]>;
  sharedLayouts: Record<string, NamedLayout[]>;
  myDefaults: Record<string, StoredLayout>;
  epoch: number;
}

const EMPTY: TableLayoutsSnapshot = {
  ready: false,
  companies: [],
  activeCompanyId: null,
  canManageDefaults: false,
  canManageLayouts: false,
  defaults: {},
  defaultNames: {},
  myLayouts: {},
  sharedLayouts: {},
  myDefaults: {},
  epoch: 0,
};

let snapshot: TableLayoutsSnapshot = EMPTY;
const listeners = new Set<() => void>();

function emit(next: TableLayoutsSnapshot): void {
  snapshot = next;
  for (const fn of listeners) fn();
}

export function subscribeTableLayouts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getTableLayoutsSnapshot(): TableLayoutsSnapshot {
  return snapshot;
}

export function __resetTableLayoutsForTest(): void {
  for (const timer of pushTimers.values()) clearTimeout(timer);
  pushTimers.clear();
  emit(EMPTY);
}

export function layoutIdKey(baseIdKey: string, companyId: number | null): string {
  return companyId != null ? `c${companyId}:${baseIdKey}` : baseIdKey;
}

export function dataGridIdKey(storageKey: string, companyId: number | null): string {
  if (isSharedDataGridStorageKey(storageKey)) return storageKey;
  return companyId != null ? `${storageKey}::c${companyId}` : storageKey;
}

const PARTS = ["order", "hidden", "shown", "widths", "pinned", "pinnedr", "groupby"] as const;

const syncKey = (idKey: string) => `dt:sync:${idKey}`;

function localTarget(tableKey: string, companyId: number | null) {
  if (familyOf(tableKey) === "dg") {
    const storageKey = tableKey.slice(DG_PREFIX.length);
    return {
      family: "dg" as const,
      idKey: dataGridIdKey(storageKey, companyId),
      marker: `dt:sync:dg:${dataGridIdKey(storageKey, companyId)}`,
    };
  }
  const idKey = isSharedDataGridStorageKey(tableKey) ? tableKey : layoutIdKey(tableKey, companyId);
  return { family: "dt" as const, idKey, marker: syncKey(idKey) };
}

function readLocal(tableKey: string, companyId: number | null): StoredLayout {
  const target = localTarget(tableKey, companyId);
  if (target.family === "dg") {
    const grid = readDataGridLayout(target.idKey);
    return {
      ...EMPTY_LAYOUT,
      order: grid.order,
      hidden: grid.hidden,
      widths: grid.widths,
      pinned: grid.pinned,
      groupBy: grid.groupBy,
    };
  }
  const read = <T>(part: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(`dt:${part}:${target.idKey}`);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  };
  return {
    ...EMPTY_LAYOUT,
    order: read<string[]>("order", []),
    hidden: read<string[]>("hidden", []),
    shown: read<string[]>("shown", []),
    widths: read<Record<string, number>>("widths", {}),
    pinned: read<string[]>("pinned", []),
    pinnedRight: read<string[]>("pinnedr", []),
    groupBy: read<string[]>("groupby", []),
  };
}

function writeLocal(tableKey: string, companyId: number | null, layout: StoredLayout): void {
  const target = localTarget(tableKey, companyId);
  try {
    if (target.family === "dg") {
      const current = readDataGridLayout(target.idKey);
      writeDataGridLayout(target.idKey, {
        order: layout.order,
        hidden: layout.hidden,
        widths: layout.widths,
        pinned: layout.pinned,
        groupBy: layout.groupBy,
        sort: current.sort,
      });
      return;
    }
    for (const part of PARTS) {
      const value =
        part === "pinnedr" ? layout.pinnedRight : part === "groupby" ? layout.groupBy : layout[part];
      localStorage.setItem(`dt:${part}:${target.idKey}`, JSON.stringify(value));
    }
  } catch {
    // quota / privacy mode — the server copy still exists; this browser just
    // won't remember it between visits.
  }
}

export function isEmptyLayout(layout: StoredLayout): boolean {
  return (
    layout.order.length === 0 &&
    layout.hidden.length === 0 &&
    layout.shown.length === 0 &&
    layout.pinned.length === 0 &&
    layout.pinnedRight.length === 0 &&
    layout.groupBy.length === 0 &&
    Object.keys(layout.widths).length === 0
  );
}

export function serializeLayout(layout: StoredLayout): string {
  const widths: Record<string, number> = {};
  for (const k of Object.keys(layout.widths).sort()) widths[k] = layout.widths[k]!;
  return JSON.stringify({
    order: layout.order,
    hidden: layout.hidden,
    shown: layout.shown,
    widths,
    pinned: layout.pinned,
    pinnedRight: layout.pinnedRight,
    groupBy: layout.groupBy,
  });
}

interface LayoutsResponse {
  companies?: LayoutCompany[];
  activeCompanyId?: number | null;
  canManageDefaults?: boolean;
  canManageLayouts?: boolean;
  defaults?: Record<string, Record<string, StoredLayout>>;
  defaultNames?: Record<string, Record<string, string>>;
  mine?: Record<string, { layout: StoredLayout; updatedAt: string | null }>;
  myLayouts?: Record<string, Array<{ id: number; name: string; layout: StoredLayout }>>;
  sharedLayouts?: Record<string, Array<{ id: number; name: string; layout: StoredLayout }>>;
}

function normalizeNamed(
  raw: LayoutsResponse["myLayouts"],
): Record<string, NamedLayout[]> {
  const out: Record<string, NamedLayout[]> = {};
  for (const [tableKey, list] of Object.entries(raw ?? {})) {
    if (!Array.isArray(list)) continue;
    out[tableKey] = list
      .filter((l) => l && typeof l.name === "string" && Number.isFinite(Number(l.id)))
      .map((l) => ({ id: Number(l.id), name: l.name, layout: normalize(l.layout) }));
  }
  return out;
}

export const MY_DEFAULT_SUFFIX = ":my-default";
const MAX_TABLE_KEY_LEN = 80;
export function myDefaultTableKey(tableKey: string): string | null {
  const key = `${tableKey}${MY_DEFAULT_SUFFIX}`;
  return key.length <= MAX_TABLE_KEY_LEN ? key : null;
}

export const myDefaultStorageKey = (idKey: string): string => `dt:mydefault:${idKey}`;

export function normalizeStoredLayout(raw: unknown): StoredLayout {
  return normalize(raw);
}

function normalize(raw: unknown): StoredLayout {
  const r = (raw ?? {}) as Partial<StoredLayout>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const widths: Record<string, number> = {};
  if (r.widths && typeof r.widths === "object") {
    for (const [k, v] of Object.entries(r.widths)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) widths[k] = n;
    }
  }
  return {
    order: list(r.order),
    hidden: list(r.hidden),
    shown: list(r.shown),
    widths,
    pinned: list(r.pinned),
    pinnedRight: list(r.pinnedRight),
    groupBy: list(r.groupBy),
  };
}

let hydrating: Promise<void> | null = null;

export async function hydrateTableLayouts(): Promise<void> {
  if (hydrating) return hydrating;
  hydrating = (async () => {
    let res: LayoutsResponse;
    try {
      res = await api.get<LayoutsResponse>("/api/table-layouts");
    } catch {
      hydrating = null;
      return;
    }
    const companyId = getActiveCompanyId();
    let changed = false;
    const repush: Array<[string, StoredLayout]> = [];
    const myDefaults: Record<string, StoredLayout> = {};

    for (const [tableKey, entry] of Object.entries(res.mine ?? {})) {
      if (tableKey.endsWith(MY_DEFAULT_SUFFIX)) {
        const base = tableKey.slice(0, -MY_DEFAULT_SUFFIX.length);
        const layout = normalize(entry?.layout);
        myDefaults[base] = layout;
        try {
          localStorage.setItem(
            myDefaultStorageKey(localTarget(base, companyId).idKey),
            JSON.stringify(layout),
          );
        } catch {
          /* best effort */
        }
        continue;
      }
      const marker = localTarget(tableKey, companyId).marker;
      const server = normalize(entry?.layout);
      const local = readLocal(tableKey, companyId);
      const lastPushed = (() => {
        try {
          return localStorage.getItem(marker);
        } catch {
          return null;
        }
      })();
      const localSerialized = serializeLayout(local);
      if (lastPushed !== null && lastPushed !== localSerialized) {
        repush.push([tableKey, local]);
        continue;
      }
      if (localSerialized === serializeLayout(server)) continue;
      writeLocal(tableKey, companyId, server);
      try {
        localStorage.setItem(marker, serializeLayout(server));
      } catch {
        /* best effort */
      }
      changed = true;
    }

    emit({
      ready: true,
      companies: Array.isArray(res.companies) ? res.companies : [],
      activeCompanyId: res.activeCompanyId ?? null,
      canManageDefaults: Boolean(res.canManageDefaults),
      canManageLayouts: Boolean(res.canManageLayouts),
      defaultNames: res.defaultNames ?? {},
      myLayouts: normalizeNamed(res.myLayouts),
      sharedLayouts: normalizeNamed(res.sharedLayouts),
      myDefaults,
      defaults: Object.fromEntries(
        Object.entries(res.defaults ?? {}).map(([cid, tables]) => [
          cid,
          Object.fromEntries(
            Object.entries(tables ?? {}).map(([t, l]) => [t, normalize(l)]),
          ),
        ]),
      ),
      epoch: snapshot.epoch + (changed ? 1 : 0),
    });

    for (const [tableKey, layout] of repush) saveMyLayout(tableKey, layout);
    hydrating = null;
  })();
  return hydrating;
}

const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const PUSH_DELAY_MS = 1200;

export function saveMyLayout(tableKey: string, layout: StoredLayout): void {
  if (!snapshot.ready) return;
  const existing = pushTimers.get(tableKey);
  if (existing) clearTimeout(existing);
  pushTimers.set(
    tableKey,
    setTimeout(() => {
      pushTimers.delete(tableKey);
      const marker = localTarget(tableKey, getActiveCompanyId()).marker;
      const done = () => {
        try {
          localStorage.setItem(marker, serializeLayout(layout));
        } catch {
          /* best effort */
        }
      };
      const path = `/api/table-layouts/${encodeURIComponent(tableKey)}`;
      const request = isEmptyLayout(layout)
        ? api.del(path)
        : api.put(path, { layout });
      request.then(done).catch(() => {});
    }, PUSH_DELAY_MS),
  );
}

export async function saveMyDefaultLayout(
  baseIdKey: string,
  layout: StoredLayout,
): Promise<void> {
  if (!snapshot.ready) return;
  const serverKey = myDefaultTableKey(baseIdKey);
  if (serverKey) {
    const path = `/api/table-layouts/${encodeURIComponent(serverKey)}`;
    if (isEmptyLayout(layout)) await api.del(path);
    else await api.put(path, { layout });
  }
  const next = { ...snapshot.myDefaults };
  if (isEmptyLayout(layout)) delete next[baseIdKey];
  else next[baseIdKey] = layout;
  emit({ ...snapshot, myDefaults: next });
}

export async function saveCompanyDefault(
  baseIdKey: string,
  layout: StoredLayout,
): Promise<void> {
  const path = `/api/table-layouts/${encodeURIComponent(baseIdKey)}/default`;
  const companyId = snapshot.activeCompanyId;
  if (isEmptyLayout(layout)) await api.del(path);
  else await api.put(path, { layout });
  if (companyId == null) return;
  const cid = String(companyId);
  const tables = { ...(snapshot.defaults[cid] ?? {}) };
  if (isEmptyLayout(layout)) delete tables[baseIdKey];
  else tables[baseIdKey] = layout;
  emit({ ...snapshot, defaults: { ...snapshot.defaults, [cid]: tables } });
}

function putMyLayouts(tableKey: string, list: NamedLayout[]): void {
  emit({
    ...snapshot,
    myLayouts: {
      ...snapshot.myLayouts,
      [tableKey]: [...list].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      ),
    },
  });
}

export async function createNamedLayout(
  tableKey: string,
  name: string,
  layout: StoredLayout,
): Promise<NamedLayout> {
  const res = await api.post<{ layout: NamedLayout }>(
    `/api/table-layouts/${encodeURIComponent(tableKey)}/layouts`,
    { name, layout },
  );
  const created: NamedLayout = {
    id: Number(res.layout.id),
    name: res.layout.name,
    layout: res.layout.layout,
  };
  putMyLayouts(tableKey, [...(snapshot.myLayouts[tableKey] ?? []), created]);
  return created;
}

export async function updateNamedLayout(
  tableKey: string,
  id: number,
  layout: StoredLayout,
): Promise<void> {
  await api.put(`/api/table-layouts/${encodeURIComponent(tableKey)}/layouts/${id}`, { layout });
  putMyLayouts(
    tableKey,
    (snapshot.myLayouts[tableKey] ?? []).map((l) => (l.id === id ? { ...l, layout } : l)),
  );
}

export async function renameNamedLayout(
  tableKey: string,
  id: number,
  name: string,
): Promise<void> {
  await api.patch(`/api/table-layouts/${encodeURIComponent(tableKey)}/layouts/${id}`, { name });
  putMyLayouts(
    tableKey,
    (snapshot.myLayouts[tableKey] ?? []).map((l) => (l.id === id ? { ...l, name } : l)),
  );
}

export async function renameCompanyDefault(tableKey: string, name: string): Promise<void> {
  await api.patch(`/api/table-layouts/${encodeURIComponent(tableKey)}/default`, { name });
  const cid = snapshot.activeCompanyId;
  if (cid == null) return;
  const key = String(cid);
  const names = { ...(snapshot.defaultNames[key] ?? {}) };
  if (name.trim()) names[tableKey] = name.trim();
  else delete names[tableKey];
  emit({ ...snapshot, defaultNames: { ...snapshot.defaultNames, [key]: names } });
}

export async function deleteNamedLayout(tableKey: string, id: number): Promise<void> {
  await api.del(`/api/table-layouts/${encodeURIComponent(tableKey)}/layouts/${id}`);
  putMyLayouts(
    tableKey,
    (snapshot.myLayouts[tableKey] ?? []).filter((l) => l.id !== id),
  );
}

// ── Company-shared layouts (mig 20260925) ───────────────────────────────────
// A layout MANAGER edits a team-wide named view; everyone in the company reads
// it. Keyed by NAME (the preset id) so a page's code seed adopts the override.
// Gated to canManageLayouts server-side; these calls are only wired for a
// manager. The snapshot is updated from the call so the picker reflects it
// without a refetch — same reason the named-layout CRUD does.

export async function saveSharedLayout(
  tableKey: string,
  name: string,
  layout: StoredLayout,
): Promise<void> {
  await api.put(`/api/table-layouts/${encodeURIComponent(tableKey)}/shared`, { name, layout });
  const list = (snapshot.sharedLayouts[tableKey] ?? []).filter((l) => l.name !== name);
  emit({
    ...snapshot,
    sharedLayouts: { ...snapshot.sharedLayouts, [tableKey]: [...list, { id: 0, name, layout }] },
  });
}

export async function deleteSharedLayout(tableKey: string, name: string): Promise<void> {
  await api.del(
    `/api/table-layouts/${encodeURIComponent(tableKey)}/shared/${encodeURIComponent(name)}`,
  );
  emit({
    ...snapshot,
    sharedLayouts: {
      ...snapshot.sharedLayouts,
      [tableKey]: (snapshot.sharedLayouts[tableKey] ?? []).filter((l) => l.name !== name),
    },
  });
}

export function readMyLineLayout(tableKey: string): { order: string[]; widths: Record<string, number> } {
  const l = readLocal(tableKey, getActiveCompanyId());
  return { order: l.order, widths: l.widths };
}

export function saveMyLineLayout(tableKey: string, order: string[], widths: Record<string, number>): void {
  const layout: StoredLayout = { ...EMPTY_LAYOUT, order, widths };
  writeLocal(tableKey, getActiveCompanyId(), layout);
  saveMyLayout(tableKey, layout);
}
