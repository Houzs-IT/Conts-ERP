import { describe, expect, it } from "vitest";
import { NAV_TABS, type NavTab } from "../components/Sidebar";
import { makeNavFilter } from "../components/navFilter";
import { isContsHiddenPath } from "../conts/navOnly";
import type { AuthUser } from "../types";
import { findInMenu, staffPageGroups, staffPageTitle, withStaffPages } from "./staffPages";
import { MOBILE_MENU_GROUPS, destinationScreen } from "./MobileApp";

const leaves = (tabs: readonly NavTab[]): string[] =>
  tabs.flatMap((t) => (t.children ? leaves(t.children) : t.to ? [t.to] : []));
const supply = NAV_TABS.filter((t) => t.label === "Supply chain");
const phoneRows = MOBILE_MENU_GROUPS.flatMap((g) => g.items);

describe("the supply chain menu on a phone", () => {
  it("has a way in for every page: a phone screen or the computer page", () => {
    const offered = new Set(staffPageGroups(supply, phoneRows).flatMap((g) => g.items.map((i) => i.to)));
    const missing = leaves(supply).filter((to) => {
      if (offered.has(to)) return false;
      const own = phoneRows.find((r) => r.to.split("?")[0] === to.split("?")[0]);
      /* A row of the phone's own menu, or a second view listed under the same name. */
      return !own && destinationScreen(to, "x").t === "staff-page" && ![...offered].some((o) => o.split("?")[0] === to.split("?")[0]);
    });
    expect(leaves(supply).length).toBeGreaterThan(5);
    expect(missing).toEqual([]);
  });

  it("opens MRP as the computer page, which draws itself for a phone", () => {
    expect(destinationScreen("/scm/mrp", "MRP")).toEqual({ t: "staff-page" });
  });

  it("does not list a page this person may not open", () => {
    const user = { id: 1, permissions: [], position_policy: null } as unknown as AuthUser;
    const open = NAV_TABS.map(makeNavFilter({ user, can: () => false, pageAccess: () => "none" }))
      .filter((t): t is NavTab => t !== null);
    const all = NAV_TABS.map(makeNavFilter({ user: { ...user, permissions: ["*"] }, can: () => true, pageAccess: () => "full" }))
      .filter((t): t is NavTab => t !== null);
    const listed = (tree: NavTab[]) => staffPageGroups(tree, phoneRows).flatMap((g) => g.items.map((i) => i.to));
    expect(listed(open)).not.toContain("/scm/purchase-orders/from-so");
    expect(listed(open).length).toBeLessThan(listed(all).length);
    expect(listed(all).filter(isContsHiddenPath)).toEqual([]);
  });

  it("adds them beside the phone's own rows, before System", () => {
    const merged = withStaffPages(
      [{ group: "Logistics", items: [{ to: "/a", label: "A" }] }, { group: "System", items: [] }],
      [{ group: "Logistics", items: [{ to: "/b", label: "B" }] }, { group: "Finance", items: [{ to: "/c", label: "C" }] }],
    );
    expect(merged.map((g) => g.group)).toEqual(["Logistics", "Finance", "System"]);
    expect(merged[0]!.items.map((i) => i.label)).toEqual(["A", "B"]);
  });

  it("finds a page by its name or group, and names the framed screen as the menu does", () => {
    const groups = [{ group: "Finance", items: [{ to: "/a", label: "Bank Recon" }, { to: "/b", label: "Ledger" }] }];
    expect(findInMenu(groups, "bank fin")[0]!.items).toHaveLength(1);
    expect(findInMenu(groups, "zzz")).toEqual([]);
    const tree = [{ label: "MRP", to: "/scm/mrp" }] as unknown as NavTab[];
    expect(staffPageTitle(tree, "/scm/mrp")).toBe("MRP");
  });
});
