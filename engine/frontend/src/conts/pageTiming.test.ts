import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { afterTheScreen } from "../lib/sideRequests";
import { pageOf, requestStarted, requestTimes, startFrameTimings } from "./pageTiming";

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

  it("hands a finished screen up without its record number, and without waiting for the bell", async () => {
    window.history.replaceState(null, "", "/scm/sales-orders/TC-SO-2611-913");
    const seen: { page: string; n: number }[] = [];
    startFrameTimings((rows) => seen.push(...rows));
    requestStarted()();
    void afterTheScreen(() => { requestStarted(); return new Promise(() => {}); });
    await new Promise((r) => setTimeout(r, 1200));
    window.dispatchEvent(new Event("pagehide"));
    expect(seen).toMatchObject([{ page: "/scm/sales-orders/:id", n: 1 }]);
  });

  it("lists its requests without a record number, a search text or a token", () => {
    const entry = {
      name: "https://scm.test/api/scm/mfg-sales-orders/TC-SO-2611-913?search=Tan&token=abc",
      startTime: 12.4, duration: 340.6, serverTiming: [{ name: "db", duration: 210.2 }],
    };
    const read = vi.spyOn(performance, "getEntriesByType").mockReturnValue([entry] as unknown as PerformanceEntryList);
    expect(requestTimes()).toEqual([{ path: "/api/scm/mfg-sales-orders/:id", at: 12, ms: 341, server: "db 210" }]);
    read.mockRestore();
  });
});
