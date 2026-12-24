import type { DesignProject } from "./renovationBetaBoard";

export type HomeSort = "newest" | "oldest" | "due" | "handover" | "building";

export function voCell(vo: { count: number; approved: number } | null | undefined): string | null {
  if (!vo?.count) return null;
  const open = vo.count - vo.approved;
  return open > 0 ? `${open} open` : `${vo.count} approved`;
}

export const HOME_SORTS: ReadonlyArray<readonly [HomeSort, string]> = [
  ["newest", "Newest first"], ["oldest", "Oldest first"], ["due", "Due soonest"], ["handover", "Handover soonest"], ["building", "Building A-Z"],
];

export function sortFromParam(v: string | null): HomeSort {
  return HOME_SORTS.find(([k]) => k === v)?.[0] ?? "newest";
}

export function sortHome(list: readonly DesignProject[], sort: HomeSort): DesignProject[] {
  const newest = newestFirst(list);
  if (sort === "newest") return newest;
  if (sort === "oldest") return newest.sort((a, b) => (a.createdAt ?? "9999").localeCompare(b.createdAt ?? "9999") || a.id - b.id);
  if (sort === "handover") return newest.sort((a, b) => (a.handover ?? "9999").localeCompare(b.handover ?? "9999"));
  if (sort === "building") return newest.sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title));
  return [...list];
}

export function onBrandList(p: { brand?: string | null }, brand: string): boolean {
  const want = brand.trim().toLowerCase();
  if (!want) return true;
  const has = p.brand?.trim().toLowerCase() ?? "";
  return !has || has === want;
}

export function searchText(p: DesignProject): string {
  const people = [p.lead, p.site, ...p.team["3"], ...p.team["2"]].map((x) => x?.name ?? "");
  return [p.title, p.name, p.tag, p.building, p.unitNo, p.customer, p.code, ...p.soDocNos, p.salesName, ...people]
    .filter(Boolean).join("\n").toLowerCase();
}

export function matchesSearch(p: DesignProject, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = searchText(p);
  const initials = initialsOf(p.building);
  return words.every((w) => hay.includes(w) || (/^[a-z]{3,6}$/.test(w) && initials.includes(w)));
}

export const initialsOf = (name: string | null | undefined): string =>
  (name ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => w[0]).join("");

export function newestFirst(list: readonly DesignProject[]): DesignProject[] {
  return [...list].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id - a.id);
}

export function keepOrder<T extends { id: number }>(list: readonly T[], order: ReadonlyMap<number, number>): T[] {
  return list.map((x, i) => ({ x, k: order.get(x.id) ?? order.size + i })).sort((a, b) => a.k - b.k).map((y) => y.x);
}

export const orderOf = (list: ReadonlyArray<{ id: number }>): Map<number, number> => new Map(list.map((x, i) => [x.id, i] as const));
