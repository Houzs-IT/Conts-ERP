import { describe, it, expect } from "vitest";
import { NAV_TABS, type NavTab } from "./Sidebar";
import { makeNavFilter, makeNavVisible, type NavFilterCtx } from "./navFilter";
import type { AuthUser } from "../types";

const rep = (over: Partial<AuthUser> = {}): AuthUser =>
  ({
    id: 1,
    email: "rep@example.test",
    name: "Rep",
    role_id: 1,
    role_name: "user",
    status: "active",
    permissions: [],
    position_name: "Sales Executive",
    department_name: "Sales Department",
    ...over,
  }) as AuthUser;

const ctxFor = (
  user: AuthUser,
  access: Record<string, string> = {},
): NavFilterCtx => ({
  user,
  can: (p) => (user.permissions ?? []).includes(p),
  pageAccess: (page) => (access[page] ?? "none") as never,
});

function desktopPaths(ctx: NavFilterCtx): string[] {
  const filterTab = makeNavFilter(ctx);
  const out: string[] = [];
  const walk = (t: NavTab) => {
    if (t.to) out.push(t.to.split("?")[0]);
    (t.children ?? []).forEach(walk);
  };
  NAV_TABS.map(filterTab)
    .filter((t): t is NavTab => t !== null)
    .forEach(walk);
  return out;
}

function phoneAllows(ctx: NavFilterCtx, to: string): boolean {
  const navVisible = makeNavVisible(ctx);
  const flat: NavTab[] = [];
  const walk = (t: NavTab) => {
    flat.push(t);
    (t.children ?? []).forEach(walk);
  };
  NAV_TABS.forEach(walk);
  const path = to.split("?")[0];
  const matches = flat.filter((t) => t.to?.split("?")[0] === path);
  return matches.length === 0 ? false : matches.some(navVisible);
}

describe("nav — Amendments for a sales rep (owner rule 2026-07-16)", () => {
  const access = { "scm.sales.orders": "edit" };

  it("shows Amendments on BOTH desktop and phone", () => {
    const ctx = ctxFor(rep(), access);
    expect(desktopPaths(ctx)).toContain("/scm/amendments");
    expect(phoneAllows(ctx, "/scm/amendments")).toBe(true);
  });

  it("shows it exactly once on desktop — no duplicate row", () => {
    const ctx = ctxFor(rep(), access);
    const hits = desktopPaths(ctx).filter((p) => p === "/scm/amendments");
    expect(hits).toHaveLength(1);
  });

  it("shows Amendments even with no SCM page access at all", () => {
    const ctx = ctxFor(rep(), {});
    expect(desktopPaths(ctx)).toContain("/scm/amendments");
    expect(phoneAllows(ctx, "/scm/amendments")).toBe(true);
  });
});

describe("nav — the rep SCM trim stays trimmed", () => {
  const leaked = [
    "/scm/consignment-orders",
    "/scm/consignment-notes",
    "/scm/consignment-returns",
    "/scm/purchase-consignment-orders",
    "/scm/purchase-consignment-receives",
    "/scm/purchase-consignment-returns",
    "/scm/accounting",
    "/scm/payment-vouchers",
    "/scm/outstanding",
    "/scm/unbilled-deliveries",
    "/scm/currencies",
    "/scm/products",
    "/scm/suppliers",
    "/scm/mrp",
    "/scm/purchase-orders",
    "/scm/grns",
    "/scm/inventory",
    "/scm/stock-takes",
    "/scm/delivery-returns",
  ];

  it.each(leaked)("hides %s from a sales rep on desktop AND phone", (path) => {
    const ctx = ctxFor(rep(), { "scm.sales.orders": "edit" });
    expect(desktopPaths(ctx)).not.toContain(path);
    expect(phoneAllows(ctx, path)).toBe(false);
  });
});

describe("nav — Adjustments gates on scm.warehouse.adjustments after the split (2026-07-18)", () => {
  const opsMember = (): AuthUser =>
    rep({ position_name: "Storekeeper", department_name: "Operation Department" });

  it("shows Adjustments to a holder of scm.warehouse.adjustments on desktop AND phone", () => {
    const ctx = ctxFor(opsMember(), {
      "scm.warehouse": "view",
      "scm.warehouse.adjustments": "edit",
    });
    expect(desktopPaths(ctx)).toContain("/scm/stock-adjustments");
    expect(phoneAllows(ctx, "/scm/stock-adjustments")).toBe(true);
  });

  it("HIDES Adjustments from the Storekeeper whitelist (warehouse+inventory view, no adjustments), who still sees Inventory", () => {
    const ctx = ctxFor(opsMember(), {
      "scm.warehouse": "view",
      "scm.warehouse.inventory": "view",
      "scm.warehouse.adjustments": "none",
      "scm.warehouse.transfers": "none",
      "scm.warehouse.stock_take": "none",
    });
    const paths = desktopPaths(ctx);
    expect(paths).not.toContain("/scm/stock-adjustments");
    expect(paths).toContain("/scm/inventory");
    expect(phoneAllows(ctx, "/scm/stock-adjustments")).toBe(false);
  });

  it("a full-cohort member (adjustments=full) sees both Inventory and Adjustments", () => {
    const ctx = ctxFor(opsMember(), {
      "scm.warehouse": "full",
      "scm.warehouse.inventory": "full",
      "scm.warehouse.adjustments": "full",
    });
    const paths = desktopPaths(ctx);
    expect(paths).toContain("/scm/stock-adjustments");
    expect(paths).toContain("/scm/inventory");
  });
});

describe("nav — office and director are untouched by the rep leaf", () => {
  const officeAccess = { "scm.sales": "edit", "scm.sales.orders": "edit" };

  it("keeps Amendments for a Sales Director (subgroup path)", () => {
    const dir = rep({
      position_name: "Sales Director",
      project_finance_viewer: true,
    });
    const ctx = ctxFor(dir, officeAccess);
    const hits = desktopPaths(ctx).filter((p) => p === "/scm/amendments");
    expect(hits).toHaveLength(1);
    expect(phoneAllows(ctx, "/scm/amendments")).toBe(true);
  });

  it.skip("keeps Amendments for non-sales office staff", () => {
    const office = rep({
      position_name: "Admin Executive",
      department_name: "Office",
    });
    const ctx = ctxFor(office, officeAccess);
    const hits = desktopPaths(ctx).filter((p) => p === "/scm/amendments");
    expect(hits).toHaveLength(1);
  });

  it("does not give the rep-only leaf to office staff", () => {
    const office = rep({
      position_name: "Admin Executive",
      department_name: "Office",
    });
    const ctx = ctxFor(office, {});
    expect(desktopPaths(ctx)).not.toContain("/scm/amendments");
  });
});

describe("nav — Finance / HR are top-level, not under Supply Chain", () => {
  const admin = () => rep({ permissions: ["*"], position_name: "IT Admin", department_name: "IT Department" });

  const topLevelLabels = (ctx: NavFilterCtx): string[] => {
    const filterTab = makeNavFilter(ctx);
    return NAV_TABS.map(filterTab)
      .filter((t): t is NavTab => t !== null)
      .map((t) => t.label);
  };

  it("Finance is a ROOT entry for a user who can see everything, HR is off", () => {
    const labels = topLevelLabels(ctxFor(admin()));
    expect(labels).toContain("Finance");
    expect(labels).not.toContain("HR");
  });

  it("neither is a child of Supply Chain any more", () => {
    const scm = NAV_TABS.find((t) => t.groupId === "scm");
    const childLabels = (scm?.children ?? []).map((c) => c.label);
    expect(childLabels).not.toContain("Finance");
    expect(childLabels).not.toContain("HR");
  });

  it("every Finance URL still resolves — a reorganisation, not a route change", () => {
    const paths = desktopPaths(ctxFor(admin()));
    for (const p of [
      "/scm/accounting", "/scm/payment-vouchers", "/scm/outstanding",
      "/scm/unbilled-deliveries", "/scm/currencies",
    ]) expect(paths).toContain(p);
  });

  it("Finance stays absent for a user with no SCM access at all", () => {
    const ctx = ctxFor(rep({ position_name: "Storekeeper", department_name: "Operation Department" }));
    expect(topLevelLabels(ctx)).not.toContain("Finance");
    expect(desktopPaths(ctx)).not.toContain("/scm/accounting");
  });

  it("a Finance-only grant shows Finance and still no other SCM area", () => {
    const ctx = ctxFor(
      rep({ position_name: "Account Executive", department_name: "Management" }),
      { scm: "view", "scm.finance": "view", "scm.finance.accounting": "view" },
    );
    const paths = desktopPaths(ctx);
    expect(paths).toContain("/scm/credit-notes");
    expect(paths).not.toContain("/scm/purchase-orders");
    expect(paths).not.toContain("/scm/inventory");
  });

  it("HR stays absent without an HR permission, even with full SCM access", () => {
    const ctx = ctxFor(
      rep({ position_name: "Purchaser", department_name: "Operation Department" }),
      { scm: "full", "scm.procurement": "full", "scm.procurement.po": "full" },
    );
    expect(topLevelLabels(ctx)).not.toContain("HR");
    expect(desktopPaths(ctx)).not.toContain("/scm/hr/commission");
  });

  it("scm.hr.read shows no HR screen at Conts", () => {
    const ctx = ctxFor(
      rep({ permissions: ["scm.hr.read"], position_name: "HR Executive", department_name: "Management" }),
    );
    const paths = desktopPaths(ctx);
    expect(paths).not.toContain("/scm/hr/commission");
    expect(paths).not.toContain("/scm/hr/settings");
  });

  it("a non-director sales rep sees neither group (hideForSalesRep survives the lift)", () => {
    const ctx = ctxFor(rep({ permissions: ["scm.hr.read"] }), { "scm.sales.orders": "edit" });
    const labels = topLevelLabels(ctx);
    expect(labels).not.toContain("Finance");
    expect(labels).not.toContain("HR");
  });

  it("desktop and phone agree on Finance's leaves", () => {
    const ctx = ctxFor(admin());
    for (const p of ["/scm/accounting"]) {
      expect(desktopPaths(ctx)).toContain(p);
      expect(phoneAllows(ctx, p)).toBe(true);
    }
  });
});

describe("nav — Assistant gates on the org.assistant.use capability", () => {
  const withCap = (v: boolean) =>
    rep({ position_name: "Operation Manager", department_name: "Operation Department", capabilities: { "org.assistant.use": v } });

  it("shows no Assistant link at Conts even when the capability is true", () => {
    const ctx = ctxFor(withCap(true));
    expect(desktopPaths(ctx)).not.toContain("/assistant");
    expect(phoneAllows(ctx, "/assistant")).toBe(false);
  });

  it("hides Assistant on both surfaces when the capability is false", () => {
    const ctx = ctxFor(withCap(false));
    expect(desktopPaths(ctx)).not.toContain("/assistant");
    expect(phoneAllows(ctx, "/assistant")).toBe(false);
  });

  it("hides Assistant when no capability set was resolved (fails closed)", () => {
    const ctx = ctxFor(rep({ position_name: "Operation Manager", department_name: "Operation Department" }));
    expect(desktopPaths(ctx)).not.toContain("/assistant");
    expect(phoneAllows(ctx, "/assistant")).toBe(false);
  });
});

describe("nav — every sub-group hub groupId still resolves", () => {
  const findGroup = (tabs: readonly NavTab[], id: string): NavTab | undefined => {
    for (const t of tabs) {
      if (t.groupId === id) return t;
      const hit = t.children && findGroup(t.children, id);
      if (hit) return hit;
    }
    return undefined;
  };

  it.each([
    "scm-sales", "scm-procurement",
    "scm-transportation", "scm-warehouse", "scm-finance",
  ])("%s exists and has children to render", (id) => {
    const g = findGroup(NAV_TABS, id);
    expect(g, `groupId "${id}" is mounted by App.tsx but absent from NAV_TABS`).toBeDefined();
    expect(g!.children?.length ?? 0).toBeGreaterThan(0);
  });
});

describe("nav: the renovation Projects and Calendar (Beta until 3 Nov 2026) show to everyone with project list access", () => {
  const office = (over: Partial<AuthUser> = {}) =>
    rep({ position_name: "Admin", department_name: "Operations", permissions: ["*"], ...over });
  const all = { "projects.list": "full" };

  const BETA = ["/renovation/projects", "/renovation/calendar", "/renovation/defects", "/renovation/handover-checklists"];

  it("shows Beta on desktop and phone", () => {
    const u = office();
    for (const p of BETA) {
      expect(desktopPaths(ctxFor(u, all))).toContain(p);
      expect(phoneAllows(ctxFor(u, all), p)).toBe(true);
    }
  });

  it("lists Projects and Calendar in that order", () => {
    const u = office();
    expect(desktopPaths(ctxFor(u, all)).filter((p) => BETA.includes(p))).toEqual(BETA);
  });

  it("still needs project list access", () => {
    const u = office({ permissions: [] });
    for (const p of BETA) expect(desktopPaths(ctxFor(u, {}))).not.toContain(p);
  });
});
