const KEEP = new Set(["Sales orders", "Service cases", "Projects", "Beta", "Supply chain", "Finance", "Mail center", "Team", "Settings"]);

export const CONTS_HIDDEN_PATHS: readonly string[] = [
  "/scm/forecast", "/scm/finance-dashboard",
  "/scm/consignment", "/scm/consignment-orders", "/scm/consignment-notes", "/scm/consignment-returns",
  "/scm/purchase-consignment-orders", "/scm/purchase-consignment-receives", "/scm/purchase-consignment-returns",
  "/scm/hr",
  "/autocount-sync",
];

export function isContsHiddenPath(to: string | undefined | null): boolean {
  if (!to) return false;
  const path = to.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return CONTS_HIDDEN_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

type NavNode = { label: string; to?: string; children?: NavNode[] };

function pruneHidden<T extends NavNode>(tabs: T[]): T[] {
  const out: T[] = [];
  for (const t of tabs) {
    if (isContsHiddenPath(t.to)) continue;
    if (t.children) {
      const children = pruneHidden(t.children);
      if (children.length === 0) continue;
      out.push({ ...t, children });
    } else {
      out.push(t);
    }
  }
  return out;
}

export function contsNavOnly<T extends NavNode>(tabs: T[]): T[] {
  return pruneHidden(tabs.filter((t) => KEEP.has(t.label)));
}

export const CONTS_AUTOCOUNT: boolean = false;

export const CONTS_HOME = "/scm/sales-orders";

export const CONTS_EXTRAS: boolean = false;
