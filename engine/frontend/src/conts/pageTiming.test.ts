import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pageOf, requestStarted, startFrameTimings } from "./pageTiming";

const routes = [...readFileSync(resolve(__dirname, "../App.tsx"), "utf8").matchAll(/path="(\/[^"]*)"/g)].map((m) => m[1]);

describe("the page name of a supply chain screen", () => {
  it("is its route, for every route in App.tsx", () => {
    expect(routes.length).toBeGreaterThan(150);
    for (const id of ["TC-SO-2611-913", "3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b", "12", "ACC-HLM-236104", "CUS%20WARDROBE"]) {
      for (const route of routes) {
        // The kind of a payment request is a word of the app's own, not a record.
        const path = route.replace(":kind", "staff-claim").replace(/:\w+/g, id);
        expect(pageOf(path)).toBe(route.replace(":kind", "staff-claim").replace(/:\w+/g, ":id"));
      }
    }
  });

  it("does not wait for a meter that was never started", () => {
    expect(() => requestStarted()()).not.toThrow();
  });

  it("hands a finished screen up without its record number", async () => {
    window.history.replaceState(null, "", "/scm/sales-orders/TC-SO-2611-913");
    const seen: { page: string; n: number }[] = [];
    startFrameTimings((rows) => seen.push(...rows));
    requestStarted()();
    await new Promise((r) => setTimeout(r, 1200));
    window.dispatchEvent(new Event("pagehide"));
    expect(seen).toMatchObject([{ page: "/scm/sales-orders/:id", n: 1 }]);
  });
});
