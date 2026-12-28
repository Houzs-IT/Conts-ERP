/** The address of the computer page that does what a phone screen shows. */
export type ScreenLike = {
  t: string;
  key?: string;
  row?: unknown;
  id?: unknown;
  projectId?: number;
};

const SCREEN_PAGES: Partial<Record<string, string>> = {
  amendments: "/scm/amendments",
  "po-amendments": "/scm/po-amendments",
  racks: "/scm/warehouses/racks",
  "mileage-capture": "/fleet-health",
  "fair-report": "/reports/fair-report",
  "delivery-planning": "/scm/delivery-planning",
  pms: "/projects?view=list",
  mail: "/mail-center",
  announcements: "/announcements",
  service: "/assr",
};

const TEAM_PAGES: Partial<Record<string, string>> = {
  members: "/team?tab=members",
  departments: "/team?tab=departments",
};

const LISTS_WITHOUT_A_ROW_PAGE = new Set([
  "/scm/products", "/scm/fleet", "/scm/drivers", "/scm/warehouses", "/scm/inventory",
  "/scm/helpers", "/scm/delivery-planning-regions",
]);

export function computerAddress(screen: ScreenLike, lists: Partial<Record<string, string>>): string | null {
  const list = screen.key ? TEAM_PAGES[screen.key] ?? lists[screen.key] : undefined;
  if (screen.t === "module" || screen.t === "searched-record") return list ?? null;
  if (screen.t === "module-detail") {
    if (!list) return null;
    const row = (screen.row ?? {}) as { id?: unknown; doc_no?: unknown };
    const ref = list === "/scm/consignment-orders" ? row.doc_no : row.id;
    const hasRowPage = !LISTS_WITHOUT_A_ROW_PAGE.has(list) && !list.startsWith("/team");
    return hasRowPage && ref != null ? `${list}/${encodeURIComponent(String(ref))}` : list;
  }
  if (screen.t === "po-amendment-detail") return `/scm/po-amendments/${String(screen.id)}`;
  if (screen.t === "pms" && screen.projectId != null) return `/projects/${screen.projectId}`;
  return SCREEN_PAGES[screen.t] ?? null;
}
