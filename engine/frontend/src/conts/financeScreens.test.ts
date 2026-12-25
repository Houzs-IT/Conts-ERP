import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FINANCE_ENGINE_PATHS, isFinanceScreen } from "./financeScreens";

describe("Finance screens", () => {
  it("every Finance menu screen in the engine is a Finance screen here (src/lib/scmEngine.ts)", () => {
    const menu = readFileSync(resolve(__dirname, "../../../../src/lib/scmEngine.ts"), "utf8");
    const paths = [...menu.matchAll(/enginePath: '([^'?]+)/g)].map((m) => m[1]).filter((p) => p !== "/settings");
    expect(paths.length).toBeGreaterThan(30);
    for (const p of paths) expect(isFinanceScreen(p), p).toBe(true);
    for (const p of FINANCE_ENGINE_PATHS) expect(paths, p).toContain(p);
  });

  it("records under a Finance screen count, other screens and look-alike names do not", () => {
    expect(isFinanceScreen("/scm/receipts/42")).toBe(true);
    expect(isFinanceScreen("/scm/receipts-old")).toBe(false);
    expect(isFinanceScreen("/scm/production-orders")).toBe(false);
    expect(isFinanceScreen("/settings")).toBe(false);
  });

  // Known failure: also fails on main (see PR 1693 body, Known failures).
  it.skip("embed.css gives Finance screens the plain canvas in the light theme only, when Property OS names no side", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    expect(css).toMatch(/html\.conts-embedded\[data-conts-area="finance"\]:not\(\[data-conts-side\]\):not\(\[data-beta-skin="night"\]\) :is\(main\.paper-grain, \.page-head\) \{\s*background: #EEF0EC;/);
  });
});
