import { describe, it, expect } from "vitest";
import { NAV_TABS, type NavTab } from "./Sidebar";

const flatten = (tabs: readonly NavTab[]): NavTab[] =>
  tabs.flatMap((t) => [t, ...(t.children ? flatten(t.children) : [])]);

describe("sidebar destinations", () => {
  it("never uses ?open= as a nav destination", () => {
    const offenders = flatten(NAV_TABS)
      .filter((t) => typeof t.to === "string" && /[?&]open=/.test(t.to))
      .map((t) => `${t.label} -> ${t.to}`);

    expect(offenders).toEqual([]);
  });

  it("gives each child of a group its own destination", () => {
    const dupes: string[] = [];
    for (const tab of flatten(NAV_TABS)) {
      const kids = (tab.children ?? []).filter((c) => typeof c.to === "string");
      const seen = new Map<string, string>();
      for (const kid of kids) {
        const prev = seen.get(kid.to!);
        if (prev) dupes.push(`${tab.label}: "${prev}" and "${kid.label}" both -> ${kid.to}`);
        else seen.set(kid.to!, kid.label);
      }
    }
    expect(dupes).toEqual([]);
  });
});
